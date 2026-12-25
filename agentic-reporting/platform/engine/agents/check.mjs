// The check of an answer. It assumes that the model believed everything a stranger wrote: nothing here relies on the prompt.
import { bare, isNumberWord, numberProblems } from "./numbers.mjs";
import { CAPITALS, ORDINARY } from "./lexicon.mjs";
import { covers, LEVELS } from "./load.mjs";
import { factsIn, finding, fitting, render, timeOf, timeText } from "./patterns.mjs";

export const LENGTH = { reason: 400, text: 320 };
export const MAX_PROPOSALS = 3;
const own = (o, k) => typeof k === "string" && Object.hasOwn(o, k);

/**
 * What this agent may propose for this rule -> [{ action, role, patterns }] or, where a person says yes first, [{ action, role, free: true }].
 * The lower of the rule's and the agent's own level counts, and anything but `ask` gets patterns only. The model never sees or sets a level.
 */
export function menu(agent, rule, { event, facts = {} }) {
  const wanted = rule?.actions?.length ? rule.actions.map((a) => ({ action: a.do, to: a.to, level: a.level })) : Object.keys(agent.may).map((action) => ({ action }));
  const out = [];
  for (const { action, to, level = "act" } of wanted) {
    if (!own(agent.may, action) || !LEVELS.includes(level)) continue;
    const lowest = LEVELS[Math.min(LEVELS.indexOf(level), LEVELS.indexOf(agent.may[action]))];
    const role = to?.startsWith?.("role.") ? to.slice(5) : agent.reports_to.role;
    if (lowest === "never" || out.some((x) => x.action === action && x.role === role)) continue;
    if (lowest === "ask") { out.push({ action, role, free: true }); continue; }
    const patterns = fitting({ kind: agent.kind, use: action, place: event.place, facts }).map((p) => p.id);
    if (patterns.length) out.push({ action, role, patterns });
  }
  return out;
}

/** Places an answer may name: where it happened, everything above it up to the agent's area, and the places of the facts. */
export function placesFor(agent, event, facts = {}) {
  const out = new Set([agent.place]);
  for (const place of [event.place, ...Object.values(facts).map((f) => f?.place)]) {
    if (!covers(agent.place, place)) continue;
    for (let p = place; covers(agent.place, p); p = p.slice(0, p.lastIndexOf("/"))) out.add(p);
  }
  return [...out];
}

/** -> { ok, problems, answer }, or { none: true } when the model says that no pattern fits. `outside` is every text that came from outside, as one string. */
export function checkAnswer(raw, { agent, rule, event, facts, outside = "" }) {
  const problems = shape(raw);
  if (problems.length) return { ok: false, problems };
  if (raw.finding === null) return { ok: false, none: true, problems: ["no pattern fits"] };
  const allowed = menu(agent, rule, { event, facts }), places = placesFor(agent, event, facts), taint = wordsOf(outside);
  if (!fitting({ kind: agent.kind, use: "finding", place: event.place, facts }).some((p) => p.id === raw.finding)) problems.push(`the finding "${cut(raw.finding)}" is not one of the patterns that fit`);
  if (raw.finding === "nothing-to-say" && raw.proposals.length) problems.push("nothing-to-say goes with an empty list of proposals");
  for (const f of raw.facts_used) if (!own(facts, f)) problems.push(`facts_used names "${cut(f)}", which was not given`);
  const named = raw.facts_used.filter((f) => own(facts, f)), used = Object.fromEntries(named.map((f) => [f, facts[f]]));
  const seen = new Set(), proposals = [];
  let free = false;
  for (const { action, role, place, pattern, text } of raw.proposals) {
    const m = allowed.find((x) => x.action === action && x.role === role);
    if (seen.has(`${action}|${role}`)) problems.push(`"${cut(action)}" is proposed twice`);
    seen.add(`${action}|${role}`);
    if (!m) { problems.push(`"${cut(action)}" to "${cut(role)}" is not on the list`); continue; }
    if (!places.includes(place)) problems.push(`the place "${cut(place)}" is not allowed here`);
    if (m.free) {
      free = true;
      if (pattern !== null || text === null) { problems.push(`"${action}" needs a text and no pattern`); continue; }
      problems.push(...textProblems(text, { places, used, taint }).map((x) => `text: ${x}`));
      proposals.push({ action, role, place, text: text.trim() });
    } else {
      // A pattern speaks about the place of its facts. With another place it would be a false sentence.
      if (text !== null || !m.patterns.includes(pattern)) { problems.push(`"${action}" needs one of its patterns and no text`); continue; }
      if (place !== event.place) { problems.push(`a pattern needs the place ${event.place}`); continue; }
      proposals.push({ action, role, place, pattern, text: render({ pattern, place, facts }).text });
    }
  }
  // The model's reason is only for the person who is asked for a yes. Otherwise nobody sees it, and the rule's title stands there.
  if (free && raw.reason !== null) problems.push(...textProblems(raw.reason, { places, used, taint }).map((x) => `reason: ${x}`));
  if (problems.length) return { ok: false, problems: [...new Set(problems)] };
  const facts_used = [...new Set([...named, ...[raw.finding, ...proposals.map((p) => p.pattern)].filter(Boolean).flatMap(factsIn)])];
  return { ok: true, problems: [], answer: { finding: finding({ pattern: raw.finding, place: event.place, facts }), finding_pattern: raw.finding, reason: free && raw.reason ? raw.reason.trim() : titleOf(rule), facts_used, proposals } };
}
export const titleOf = (rule) => String(rule?.title ?? rule?.id ?? "");

function shape(a) {
  const keys = (o, want) => o && typeof o === "object" && !Array.isArray(o) && Object.keys(o).sort().join() === [...want].sort().join();
  if (!keys(a, ["finding", "reason", "facts_used", "proposals"])) return ["the answer must have exactly finding, reason, facts_used and proposals"];
  const out = [], textOrNull = (v, name) => { if (v !== null && (typeof v !== "string" || !v.trim())) out.push(`${name} must be a text or null`); else if (v?.length > LENGTH[name]) out.push(`${name} is longer than ${LENGTH[name]} characters`); };
  if (a.finding !== null && typeof a.finding !== "string") out.push("finding must be the id of a pattern or null");
  textOrNull(a.reason, "reason");
  if (!Array.isArray(a.facts_used) || a.facts_used.length > 20 || !a.facts_used.every((f) => typeof f === "string")) out.push("facts_used must be a list of names");
  if (!Array.isArray(a.proposals) || a.proposals.length > MAX_PROPOSALS) out.push(`proposals must be a list of at most ${MAX_PROPOSALS}`);
  else for (const p of a.proposals) {
    if (!keys(p, ["action", "role", "place", "pattern", "text"]) || ![p.action, p.role, p.place].every((x) => typeof x === "string") || !(p.pattern === null || typeof p.pattern === "string")) out.push("a proposal must have exactly action, role, place, pattern and text");
    else textOrNull(p.text, "text");
  }
  return out;
}

const ABOUT_ONE = /\b(he|she|him|her|his|hers|(the|this|that|a|one) (child|baby|boy|girl|mother|patient|worker|distributor))\b/i;
const HEALTH_WORKER = /\ba health worker should look at (this|it)\b/gi;
// Signs of illness in the languages people write in. Not complete, and it can't be: that is why messages without a yes come from patterns.
export const SYMPTOM = /(?<!\p{L})(vomi\p{L}*|nause\p{L}*|rash\p{L}*|fever\p{L}*|diarrh\p{L}*|dizz\p{L}*|itch\p{L}*|swell\p{L}*|swollen|headache\p{L}*|pain\p{L}*|ache\p{L}*|cough\p{L}*|convuls\p{L}*|seizure\p{L}*|faint\p{L}*|unconscious\p{L}*|bleed\p{L}*|blood\p{L}*|weakness|drows\p{L}*|sleepy|sick\p{L}*|ill|illness|infection\p{L}*|hives|fi[eè]vre\p{L}*|douleur\p{L}*|toux|malade\p{L}*|bouton\p{L}*|ulti|bukhar|dast|dard|chakkar)(?!\p{L})/iu;
const MEDICAL = /\b(paracetamol|ibuprofen|aspirin|antibiotic\w*|diagnos\w*|allerg\w*|overdos\w*|inject\w*|prescri\w*|symptom\w*|treat|treated|treating|treatment|cure\w*|re-?dose|hospital\w*|clinic\w*|(stop|start|keep|continue) (giving|taking)|give (it|them|more|another|half)|harmless|dangerous|poison\w*|fatal|died?|dead|death)\b/i;

// HCM can't tell "synced but had nothing to send" from "did not sync". In HCM a "task" is a delivery to a person.
const NO_SYNC = /(?:\b(?:not|never|no|without|failed to|stopped)|n[’']t)\s+(\p{L}+\s+)?sync/iu;

export function textProblems(text, { places, used, taint }) {
  const out = [];
  if (/[^\x20-\x7e\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff–—’‘“”…]/.test(text)) return ["only plain letters, on one line"];
  if (/https?:|www\.|\p{L}\.\p{L}|[@<>{}\\[\]|#*_`~^=]/iu.test(maskPlaces(text, places))) out.push("no links, addresses or markup");
  let rest = maskPlaces(text, places);
  // a fact that is a date or a word may be repeated exactly as it was shown
  for (const f of Object.values(used)) if (typeof f?.value === "string" && f.value.length > 2) rest = rest.replaceAll(f.value, " ¤ ");
  // The time of a fact as the prompt shows it, with or without the hour and the year
  const times = Object.values(used).map((f) => timeText(timeOf(f))).filter(Boolean).flatMap((t) => [t, t.replace(", ", " at "), t.split(", ")[0], t.split(", ")[0].replace(/ \d{4}$/, "")]);
  for (const t of times.sort((x, y) => y.length - x.length)) rest = rest.replace(new RegExp(`(?<![\\d:])${RegExp.escape(t)}(?![\\d:])`, "g"), " ¤ ");
  if (/\//.test(rest)) out.push("a place that is not allowed here, or a slash");
  if ((rest.match(/\d/g) ?? []).length >= 7 && /\d(?:[\s().-]?\d){6,}/.test(rest)) out.push("looks like a phone number");
  out.push(...numberProblems(rest, used));
  if (ABOUT_ONE.test(rest)) out.push("nothing about a single child or worker");
  if (MEDICAL.test(rest.replace(HEALTH_WORKER, " "))) out.push(`nothing medical beyond "a health worker should look at this"`);
  if (SYMPTOM.test(rest)) out.push("no symptoms");
  if (NO_SYNC.test(rest)) out.push(`say "no records arrived", never that somebody did not sync`);
  if (/\btasks?\b/i.test(rest)) out.push(`say "to-do", never "task"`);
  for (const [w] of rest.matchAll(/\p{L}+/gu)) {
    const low = stem(w);
    const ordinary = ORDINARY.has(bare(w)) || ORDINARY.has(low) || isNumberWord(bare(w));     // number words were checked above
    if (w[0] !== w[0].toLowerCase() && !ordinary && !CAPITALS.has(w)) out.push(`"${cut(w)}" could be a name`);
    else if (!ordinary && taint.has(low)) out.push(`"${cut(w)}" was copied from the message`);
  }
  return out;
}

/** Longest first, and only as whole words, so that a short place name can't hide a longer one. */
function maskPlaces(text, places) {
  const names = [...new Set(places.flatMap((p) => [p, ...p.split("/")]))].filter((n) => n.length > 2).sort((a, b) => b.length - a.length);
  return names.reduce((t, n) => t.replace(new RegExp(`(?<![\\p{L}\\d/])${RegExp.escape(n)}(?![\\p{L}\\d/])`, "gu"), " ¤ "), text);
}
const stem = (w) => bare(w).replace(/s$/, "");
export const wordsOf = (text) => new Set([...String(text).matchAll(/\p{L}{2,}/gu)].map(([w]) => stem(w)));
const cut = (s) => String(s).replace(/[^\p{L}\d ./_-]/gu, "?").slice(0, 60);
