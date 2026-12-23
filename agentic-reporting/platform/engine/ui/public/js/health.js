// Is a story about a child's health, and has somebody answered it?
const HEALTH_SKIPS = { unchecked: "unchecked", unclear: "maybe" };
/** The judge's question about health: marked `urgent`; events stored before that mark existed only show it in the id of the rule. */
export const asksHealth = (e) => e.data?.purpose === "judge" && (e.data.urgent === true || /health/.test(e.data.rule ?? ""));
const gaveUp = (e) => e.type === "agent.failed" && e.data?.last !== false && asksHealth(e);
/** How sure it is that a story is about a child's health. "yes": reported as a side effect, a word of the list was found (`alert`), or the judge said yes.
    "maybe": the judge read it and couldn't tell. "unchecked": nobody has read it for that. null: nothing points to it. A word found always wins. */
export function aboutHealth(events) {
  if (events.some((e) => e.type === "side_effect.reported")) return "yes";
  const rules = new Set(events.filter((e) => e.data?.health === true).map((e) => e.data.rule)), skipped = events.map((e) => e.type === "rule.skipped" && HEALTH_SKIPS[e.data?.why]).filter(Boolean), failed = events.some(gaveUp);
  if (!rules.size && !skipped.length && !failed) return null;
  if (events.some((e) => rules.has(e.data?.rule) && e.type === "rule.matched" && e.data.alert === true)) return "yes";
  const said = events.filter((e) => e.type === "agent.answered" && (asksHealth(e) || (e.data?.purpose === "judge" && rules.has(e.data.rule)))).map((e) => e.data.answer);
  return said.includes("yes") ? "yes" : said.length || skipped.includes("maybe") ? "maybe" : "unchecked";
}
export const HEALTH = { yes: "About a child's health", maybe: "Not clear whether it is about a child's health", unchecked: "Nobody has checked whether it is about a child's health" };
/** Open until somebody answered the message about it, or marked the report as seen, after the last sign of it. "The medicine has arrived" closes nothing here. */
export function healthOpen(events) {
  if (!aboutHealth(events)) return false;
  const about = new Set(events.filter((e) => e.type === "action.done" && e.data?.health === true).flatMap((e) => [e.id, e.data.action_id]));
  const closes = (e) => e.type === "report.seen" || (e.type === "reply.received" && [e.cause, ...(e.causes ?? []), e.data?.action_id].some((x) => x && about.has(x)));
  // Somebody's own answer, sent back to them, is no new sign.
  const own = (e, i) => { const r = events.slice(0, i).findLast((x) => x.type === "reply.received"), by = r?.data?.by, to = e.data?.to; return Boolean(by && to && by.role === to.role && (by.place ?? null) === (to.place ?? null)); };
  // Whether the answer itself is about somebody's health may stay unclear. That stands under "Not looked at yet"; it doesn't undo the answer. A clear sign in it does: then a health message goes out.
  const answers = (e) => { const id = e.data?.report ?? e.data?.for ?? events.find((x) => x.id === e.cause)?.data?.report, r = id && events.find((x) => x.id === id); return Boolean(r && closes(r)); };
  return events.findLastIndex(closes) < events.findLastIndex((e, i) => e.type === "side_effect.reported" || ((gaveUp(e) || (e.type === "rule.skipped" && HEALTH_SKIPS[e.data?.why])) && !answers(e)) || (e.type === "action.proposed" && e.data?.health === true && !e.data.own_answer && !own(e, i)));
}
/** Who said "I'm looking after this" last. It closes nothing. */
export const careOf = (events) => { const e = events.findLast((x) => x.type === "report.taken"); return e ? { by: e.data.by, at: e.at } : null; };
