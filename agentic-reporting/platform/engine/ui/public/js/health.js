// Is a story about a child's health, and has the person who was asked answered it?
export const UNSURE = new Set(["unclear", "not_checked"]);
export const isSeen = (e) => e.type === "report.seen" && e.data?.read_only !== true;
export const byAsked = (e) => e.type === "reply.received" && e.data?.asked === true;
/** Somebody answered the call itself, by voice, with a button or by typing. It settles no question about health: that still needs a written answer or "Seen". */
export const byPhone = (e) => e.type === "call.answered";
const HEALTH_SKIPS = { unchecked: "unchecked", unclear: "maybe" };
/** The judge's question about health: marked `urgent`; events stored before that mark existed only show it in the id of the rule. */
export const asksHealth = (e) => e.data?.purpose === "judge" && (e.data.urgent === true || /health/.test(e.data.rule ?? ""));
const gaveUp = (e) => e.type === "agent.failed" && e.data?.last !== false && asksHealth(e);
/** How sure it is that a story is about a child's health. "yes": reported as a side effect, a word of the list was found (`alert`), or the judge said yes.
    "maybe": the judge read it and couldn't tell, or a clear sign kept its words from the model. "unchecked": nobody has read it for that, or the words were only doubtful. null: nothing points to it. A word found always wins. */
export function aboutHealth(events) {
  if (events.some((e) => e.type === "side_effect.reported")) return "yes";
  const rules = new Set(events.filter((e) => e.data?.health === true).map((e) => e.data.rule)), skipped = events.map((e) => e.type === "rule.skipped" && HEALTH_SKIPS[e.data?.why]).filter(Boolean), failed = events.filter(gaveUp);
  if (!rules.size && !skipped.length && !failed.length) return null;
  if (events.some((e) => rules.has(e.data?.rule) && e.type === "rule.matched" && e.data.alert === true)) return "yes";
  const said = events.filter((e) => e.type === "agent.answered" && (asksHealth(e) || (e.data?.purpose === "judge" && rules.has(e.data.rule)))).map((e) => e.data.answer);
  return said.includes("yes") ? "yes" : said.length || skipped.includes("maybe") || failed.some((e) => e.data.sign === "health") ? "maybe" : "unchecked";
}
export const HEALTH = { yes: "About a child's health", maybe: "Not clear whether it is about a child's health", unchecked: "Nobody has checked whether it is about a child's health" };
/** Open until the person who was asked answered the message about it, or somebody marked the report as seen, after the last sign of it. "The medicine has arrived" closes nothing here. */
export function healthOpen(events) {
  if (!aboutHealth(events)) return false;
  const about = new Set(events.filter((e) => e.type === "action.done" && e.data?.health === true).flatMap((e) => [e.id, e.data.action_id]));
  const closes = (e) => isSeen(e) || (byAsked(e) && [e.cause, ...(e.causes ?? []), e.data?.action_id].some((x) => x && about.has(x)));
  // Somebody's own answer, sent back to them, is no new sign. Only the message that came from that answer counts, by the same path as ownAnswer() in core/http/reading.mjs.
  const own = (e) => {
    const find = (id) => id && events.find((x) => x.id === id), from = find(e.cause), reply = from?.type === "reply.received" ? from : find(from?.data?.report ?? from?.data?.event), by = reply?.data?.by, to = e.data?.to;
    return Boolean(reply?.type === "reply.received" && by && to && by.role === to.role && (by.place ?? null) === (to.place ?? null));
  };
  // Whether the answer itself is about somebody's health may stay unclear. That stands under "Not looked at yet", or somebody gets a message about it; it doesn't undo the answer. A clear sign in it does: then a health message goes out.
  const answers = (e) => { const from = [e.cause, ...(e.causes ?? [])].map((c) => c && events.find((x) => x.id === c)?.data).filter(Boolean), ids = [e.data?.report, e.data?.for, ...from.flatMap((d) => [d.report, d.event])]; return ids.some((id) => { const r = id && events.find((x) => x.id === id); return Boolean(r && closes(r)); }); };
  return events.findLastIndex(closes) < events.findLastIndex((e) => e.type === "side_effect.reported" || ((gaveUp(e) || (e.type === "rule.skipped" && HEALTH_SKIPS[e.data?.why])) && !answers(e)) || (e.type === "action.proposed" && e.data?.health === true && !e.data.own_answer && !own(e) && !(UNSURE.has(e.data.urgent) && answers(e))));
}
/** What stands beside an open health question, true for everybody who sees the story: whether there is an answer by the person who was asked, and whether a later report or a message about health is still without one. */
export const notAnswered = (events) => {
  const answer = events.findLastIndex(byAsked), left = events.findLastIndex((e) => /^action\.(proposed|done)$/.test(e.type ?? "") && e.data?.health === true && !e.data.own_answer && !events.some((x) => byAsked(x) && x.data.action_id === e.data.action_id));
  const report = events.findLastIndex((e) => /^(report\.received|[a-z_]+\.reported(_out)?)$/.test(e.type ?? ""));
  if (answer >= 0) return left > answer ? "The last message about it has no answer yet." : report > answer ? "There is an answer below, but a later report has none yet." : left >= 0 ? "There is an answer below, but the message about health has none yet." : "There is an answer below.";
  if (events.some(byPhone)) return "There is an answer by phone, but the question about health is still open.";
  return events.some((e) => e.type === "reply.received") ? "The person who was asked hasn't answered yet." : "Nobody has answered this yet.";
};
/** Who said "I'm looking after this" last. It closes nothing. */
export const careOf = (events) => { const e = events.findLast((x) => x.type === "report.taken"); return e ? { by: e.data.by, at: e.at } : null; };
