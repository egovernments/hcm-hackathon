/* Partner figures are totals for the whole campaign. A title that names days or a cycle would say something else, so those words go.
   Plain JavaScript: the editor, the reading page and the tests use the same rule. */
const M = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?|janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)";
const DAY = `\\d{1,2}(?:\\s+${M})?(?:\\s+\\d{4})?\\s*(?:to|until|au|-|–)\\s*\\d{1,2}\\s+${M}(?:\\s+\\d{4})?|\\d{1,2}\\s+${M}(?:\\s+\\d{4})?|\\d{4}-\\d\\d-\\d\\d(?:\\s*(?:to|-|–)\\s*\\d{4}-\\d\\d-\\d\\d)?|(?:the\\s+)?last\\s+(?:\\d+\\s+)?(?:days?|weeks?)|days?\\s+\\d+(?:\\s*(?:to|-|–)\\s*(?:day\\s+)?\\d+)?`;
const CYCLE = "(?:cycles?|rounds?)\\s+\\d+(?:\\s*(?:to|and|&|,|-|–)\\s*(?:cycle\\s+|round\\s+)?\\d+)*";
const LINK = "(?:\\s*[,:;(–·-]\\s*|\\s+(?:in|for|of|on|during|from|after|over|up to)\\s+|\\s+|^(?:in|on|during|from|after|over)\\s+)?";
const ACROSS = /^(achievement_change|dropoff_|children_lost_|full_course)/;
const figures = (sections) => sections.filter((s) => s.query?.kind && s.show !== "text" && !s.data);
const cycleOf = (fs) => fs?.find((f) => f.dimension === "cycle" && (f.op ?? "eq") === "eq")?.value;
/** The one cycle everything in it is about, by its own filters: partners do have totals by cycle. */
export function oneCycle(spec) { const all = cycleOf(spec.filters); if (all) return String(all); const l = figures(spec.sections ?? []).map((s) => cycleOf(s.query.filters)); return l.length && l.every((c) => c && c === l[0]) ? String(l[0]) : null; }
/** The cycle a report is about: every figure names it, except a list that sets the cycles side by side. */
export function aboutCycle(spec) { return cycleOf(spec.filters) ?? oneCycle({ sections: (spec.sections ?? []).filter((s) => ![s.query?.dimension, s.query?.by].includes("cycle")) }); }
/** The title without days, and without a cycle its figures aren't about. `whole` is the campaign's own span in words, which may stay. */
export function untimed(title, { sections = [], filters = [] } = {}, whole = "") {
  const text = String(title ?? ""), one = oneCycle({ sections, filters }), keys = figures(sections).flatMap((s) => [s.query.measure, ...(s.query.measures ?? [])]).filter(Boolean), same = (t) => t.replace(/\s+/g, " ").trim().toLowerCase();
  const okCycle = (t) => { const n = t.match(/\d+/g) ?? []; return (one && n.length === 1 && same(one).endsWith(" " + n[0])) || (n.length > 1 && keys.some((k) => ACROSS.test(k))) || (n.length > 0 && n.every((x) => keys.length > 0 && keys.every((k) => k.endsWith("_cycle_" + x)))); };
  let hit = false; const cut = (t, re, keep) => t.replace(new RegExp(`(${LINK})(?<![\\p{L}\\d])(${re})(?![\\p{L}\\d])(\\s*\\))?`, "giu"), (all, link, what, close) => { if (keep(what)) return all; hit = true; return /\(/.test(link) && !close ? " (" : " "; });
  const t = cut(cut(text, DAY, (x) => !!whole && same(whole).startsWith(same(x))), CYCLE, okCycle); if (!hit) return text;
  const done = t.replace(/\(\s*\)/g, " ").replace(/\s+([,:;)])/g, "$1").replace(/([,:;])(?:\s*[,:;])+/g, "$1").replace(/\s{2,}/g, " ").replace(/^[\s,:;–·-]+|[\s,:;–·-]+$/g, "").replace(/\s+(?:in|for|of|on|during|from|after|over|and|to)$/i, "");
  return done ? done[0].toUpperCase() + done.slice(1) : "";
}
