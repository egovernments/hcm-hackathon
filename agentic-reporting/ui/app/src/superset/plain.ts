/* Words that make sense on a dashboard but not in a report, put right. Only words written by the bridge or matched whole are touched,
   and never a figure. Used when a dashboard becomes a draft, and by the reading page for reports saved before this. No screen code. */
import type { Section } from "../types";

type P = Section & { origin?: string };
export const TAB = "The parts below are from this tab of the dashboard.", HEADING = "The parts below are under this heading on the dashboard.";
/** A tab or heading of the dashboard: only its name is shown. The sentence stays in the part, because files leave out a part without words. */
export const isHeading = (s: P) => !!s.origin && s.show === "text" && [TAB, HEADING].includes((s.text ?? "").trim());
/** A pointer for people looking at the dashboard. */
const POINTER = /^They are not ranked: see “[^”]+”\.$/;
export const onlyThere = (s: P) => !!s.origin && s.show === "text" && POINTER.test((s.text ?? "").trim());
/** The dashboard's own legend, when it says exactly our limits, is no claim about a result. Blanked at the same length, so marks in the text keep their place. */
const LEGEND = /\bLow(?: \(\w+\))? is under (\d+)%\. Moderate(?: \(\w+\))? is (\d+)% to under (\d+)%\. High(?: \(\w+\))? is (\d+)% and over\./g;
export const toCheck = (text: string, [a, b]: readonly number[]) => text.replace(LEGEND, (m, ...n) => [a, a, b, b].every((v, i) => Math.round(v! * 100) === +n[i]) ? " ".repeat(m.length) : m);
export const DRAFTED = "Drafted by fixed rules from the figures above. Check it and make it yours.";
export const isDrafted = (s: P) => s.origin === "drafted_conclusion";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const day = (t: string) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(t), name = m && MONTHS[+m[2] - 1]; return m && name ? `${+m[3]} ${name} ${m[1]}` : t; };
const low = (t: string) => t.replace(/^Cycle /, "cycle ");
/** The two sentences of the drafted conclusion with days or cycles in them. Any other line stays as it is, so nobody's own words change. */
const line = (t: string) => t
  .replace(/^(• .+ (?:rose|fell) from \S+ on )(\d{4}-\d\d-\d\d)( to \S+ on )(\d{4}-\d\d-\d\d)\.$/, (_m, a, x, b, y) => `${a}${day(x)}${b}${day(y)}.`)
  .replace(/^(• .+ by cycle): from (\S+) in (Cycle \d+) to (\S+) in (Cycle \d+)\.$/, (_m, a, lo, l, hi, h) => `${a}: highest ${hi} in ${low(h)}, lowest ${lo} in ${low(l)}.`);

/** The dashboard's short word for a measure that has a name of its own. One figure, one name: the pack's (app/catalogue/definitions.json). Other kinds of coverage keep their word before it. */
const SHORT = /(?<!\b(?:net|population|visit|household|people|treatment|cumulative) )\bcoverage\b/gi;
const named = (t: string, measure?: string) => { const name = measure === "net_coverage" ? "net coverage" : "target achievement"; return t.replace(SHORT, (w) => w[0] === "C" ? name.replace(/^./, (x) => x.toUpperCase()) : name); };

export function plain<T extends P>(s: T): T {
  if (!s.origin) return s; const out = { ...s };
  if (out.title) out.title = out.title.replace(/\bLGAs\b/g, "districts").replace(/\bLGA\b/g, "district").replace(/^districts?\b/, (w) => "D" + w.slice(1));
  if (out.title) out.title = named(out.title, out.query?.measure); if (out.note && !isDrafted(out)) out.note = named(out.note, out.query?.measure);
  if (out.show === "text" && out.text) {
    // The report has its own colours for these.
    out.text = out.text.replace(/\b(Low|Moderate|High) \((?:red|orange|amber|brown|yellow|green|blue)\)/g, "$1");
    if (!isDrafted(out)) out.text = named(out.text);
    if (isDrafted(out)) out.text = out.text.split("\n").map(line).join("\n");
  }
  if (isDrafted(out) && out.note === DRAFTED) out.note = "";
  const q = out.query; if (q?.kind === "breakdown" && q.dimension === "cycle" && !q.by && q.sortBy !== "group") out.query = { ...q, sortBy: "group", sort: "asc" };
  return out;
}
