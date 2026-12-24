// Coverage of the whole target beside coverage where the campaign has started: one wording and one rule, for the page and for messages. No I/O.
import { coverageWhereStarted } from "../../../../app/catalogue/place-state.mjs";
import { band, pct } from "./facts.mjs";
const LEFT = / Left out of the second:.*$/;
/**
 * whole, last: { overall, started }, the shares target_achievement and coverage_where_started over the whole campaign, and in `cycle` alone. Either is null without records, so null alone never means "not started": `left` says that.
 * left: how many communities sent nothing in that cycle, by placeState() key: { waiting, postponed, later, silent, … }.
 * Null when there is nothing to say. Else { line, short, word } for the page, and { email, sms } for messages, both about the whole campaign, like the main sentence.
 * The line shows wherever the two figures differ; `word`, `email` and `sms` are "" unless they differ by 5 points or more, or the status would be another.
 */
export function whereStarted({ whole = null, last, left, cycle }) {
  const two = (x) => ({ ...x, ...coverageWhereStarted({ overall: x.overall ?? undefined, started: x.started ?? undefined, left }), left: coverageWhereStarted({ overall: 0, left }).left }), w = whole && two(whole), l = two(last), nowhere = typeof last.started !== "number" && !left.silent && !left.unknown, all = Object.values(left).reduce((a, x) => a + x, 0);
  // Under 5 communities: the two percentages without the numbers behind them, and nothing at all where none has started.
  const small = all < 5 || (left.waiting > 0 && left.waiting < 5), soft = (t) => small ? t.replace(LEFT, " The second leaves out places that have not started.") : t; if (small && nowhere) return null;
  const line = w?.both ? [soft(w.sentence), nowhere ? `${cycle} has not started here.` : l.both ? `${cycle}: ${l.sentence.replace(LEFT, "")}` : ""].filter(Boolean).join(" ") : l.sentence && (l.both || nowhere) ? `${cycle}: ${soft(l.sentence)}` : nowhere && l.left ? `${cycle} has not started here. Left out: ${l.left}.` : ""; if (!line) return null;
  // Beside the status, and in a message, only where it explains the figure.
  const far = (x) => Boolean(x?.both) && (x.started - x.overall >= .05 || band(x.overall) !== band(x.started)), much = far(w), word = much && band(w.overall) !== "HIGH" ? `partly because ${cycle.toLowerCase()} hasn't started ${nowhere ? "here" : "everywhere here"}` : "";
  const sms = much ? `${pct(w.started)} where the campaign has started.` : "";
  /** For the top of the page: one figure, one sentence, and only where it explains the first figure. Two shares close together only raise a question there; `line` has both, under "How is this counted?". */
  const short = nowhere ? `${cycle} has not started here.` : much ? `Where the campaign has started, it reached ${pct(w.started)}.` : !w?.both && far(l) ? `Where ${cycle.toLowerCase()} has started, it reached ${pct(l.started)}.` : "";
  return { line, short, word, sms, email: sms && `${sms} ${small ? "That leaves out places that have not started." : `Left out: ${w.left}.`}` };
}
