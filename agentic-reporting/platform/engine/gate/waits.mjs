// A request that waits for a yes must not stay unseen behind a message about somebody's health (CONTRACT.md, 59).
// Such a message replaces the ordinary one to the same person. So it says that a request waits, if one does; if the request comes later, one short message says so.
import { waitsFor } from "./answers.mjs";
import { decide } from "./levels.mjs";
import { unconfirmed, withSentence } from "./calls.mjs";
import { contents, isUntrusted, performerOf, record } from "./propose.mjs";

const reportOf = (ctx, a) => ctx.ledger.match(a.proposed.cause)?.event.data.report;
const isFor = (x, to) => Boolean(x && to && x.role === to.role && x.place === to.place);
const isOut = (a) => Boolean(a?.started) && a.state !== "failed";

/** The request about the same report that waits for this very person, or undefined. */
export const waitingFor = (ctx, report, to) => (report ? ctx.ledger.actions().find((a) => a.state === "waiting" && a.run === ctx.core.now().run && reportOf(ctx, a) === report && isFor(waitsFor(ctx, a), to)) : undefined);

/** Once for each request: the ordinary message about it was left out for one about somebody's health, and that one couldn't mention the request yet.
 *  Worked out from the log each time, so it doesn't matter where the engine was interrupted. A request that is answered by then isn't mentioned any more. */
export function tellWaiting(ctx) {
  if (ctx.mode() === "stopped") return;
  for (const a of ctx.ledger.actions()) {
    if (a.state !== "waiting" || a.run !== ctx.core.now().run || ctx.ledger.action(`waits_${a.id}`)) continue;
    const m = ctx.ledger.match(a.proposed.cause)?.event, rule = m && ctx.rules.get(m.data.rule), want = waitsFor(ctx, a); if (!m?.data.report || !rule || !want) continue;
    const about = ctx.ledger.reports().get(m.data.report)?.matches.flatMap((x) => x.actions).map((id) => ctx.ledger.action(id)).filter((x) => isFor(x.proposed.data.to, want)) ?? [];
    const instead = about.map((x) => x.end?.data.told_by).filter(Boolean).map((id) => ctx.ledger.action(id)).find(isOut);
    if (!instead || about.some((x) => isOut(x) && x.proposed.data.says_request === a.id)) continue;
    ctx.tx(() => send(ctx, a, m, rule, ctx.directory.find(want.role, want.place)));
  }
}
function send(ctx, a, m, rule, to) {
  if (!to) return;
  const id = `waits_${a.id}`, def = ctx.actions.get("message.staff"), by = { kind: "rule", id: rule.id }, performer = performerOf(ctx, rule, m, by), causes = [m, a.last];
  const rendered = ctx.render({ pattern: "request-waits", place: m.place, facts: [], language: to.language }), open = unconfirmed(ctx, causes), said = open ? withSentence(ctx, rendered, "not-confirmed", to.language) : rendered, input = { to: { role: to.role, place: to.place }, place: m.place, text: said.text };
  const d = decide(ctx, { action: def.id, input, to, performer, entry: { level: "act" }, place: m.place, campaign: m.campaign, untrusted: causes.some(isUntrusted), ownText: true });
  record(ctx, { id, def, d, data: contents(ctx, { id, action: def.id, def, to, input, place: m.place, performer, by, rule, rendered: { ...rendered, native_read: said.native_read }, unconfirmed: open }), performer, rule, causes: causes.map((e) => e.id), match: m, extra: { pattern: "request-waits", for_request: a.id } });
}
