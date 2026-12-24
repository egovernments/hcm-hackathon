// May this recipient read this message? Asked of the access policy directly before an email really leaves, for the recipient's own role and place,
// whoever the message is from. Whatever isn't clear means no: a figure the policy doesn't know, a place outside, a policy that can't be read.
import { factsIn } from "../agents/patterns.mjs";

/** What each fact is called in the access policy. null: about the engine's own work, so no figure of the campaign; the place still counts. */
export const MEASURES = {
  "stock.balance": "closing_stock", "stock.last_received": "stock_received", "sync.up_today": "days_synced", "sync.last_up": "days_silent", "sync.hours_since_up": "days_silent",
  "refusals.today": "refused", "side_effects.today": "side_effects", "coverage.today": "coverage_of_day_target", "coverage.campaign": "coverage_of_whole_target_so_far",
  "campaign.rest_day": null, "findings.left": null, "follow_up.made": null, "follow_up.open": null,
};
const HEALTH = "side_effects"; // a message about somebody's health, or a number of them, is for those who may see side effects
const NO = {
  typed: "A person typed this text. Only fixed sentences go out by email. Nothing was sent by email.",
  text: "The model wrote this text. Only fixed sentences go out by email. Nothing was sent.", place: "This person may not see something about this place. Nothing was sent.",
  figure: "This person may not see a figure in this message. Nothing was sent.", policy: "It couldn't be checked whether this person may read this. Nothing was sent.",
};

/** -> null when they may, otherwise the sentence that says why nothing is sent. Never throws. */
export function notReadable(ctx, id) {
  try {
    const a = ctx.ledger.action(id), p = a.proposed.data, { to, place, pattern } = p, campaign = a.proposed.campaign, claims = ctx.rights.claimsFor({ id: "recipient", role: to.role, place: to.place });
    if (p.proposed_by) return NO.typed;
    if (p.by.kind === "agent" && p.list === "actions" && !pattern) return NO.text;
    const held = p.collected ? ctx.ledger.limits().find((l) => l.event.id === a.proposed.cause).held.map((x) => x.proposed.data.place) : [];
    for (const where of new Set([place, ...held])) if (!ctx.rights.may(claims, "view", where, campaign).ok) return NO.place;
    const facts = [...(p.facts ?? []).map((f) => [f.fact, f.place ?? place]), ...namedBy(pattern).map((f) => [f, place])];
    for (const [fact, where] of facts) {
      if (!Object.hasOwn(MEASURES, fact)) return NO.figure;
      if (!(MEASURES[fact] === null ? ctx.rights.may(claims, "view", where, campaign) : ctx.rights.maySee(claims, MEASURES[fact], where, campaign)).ok) return NO.figure;
    }
    if ((p.health || p.about_health || p.urgent || p.flood) && !ctx.rights.maySee(claims, HEALTH, place, campaign).ok) return NO.figure;
    return null;
  } catch (e) { ctx.say(`email ${id}: the check of what the recipient may read failed: ${e.message}`); return NO.policy; }
}
/** The facts a sentence names. One made of several sentences ("joined") names none itself; its facts all stand in the message. */
const namedBy = (pattern) => (pattern && pattern !== "joined" ? factsIn(pattern) : []);
