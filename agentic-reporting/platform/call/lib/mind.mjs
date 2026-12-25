// Understands what somebody on the phone wants: a report, a question, both, a correction or goodbye. It only chooses and words; it stores, passes on and decides nothing.
// Whatever the model answers is checked here. If a check fails, turn() throws, and the desk goes on with its fixed rules.
import { claude } from "../../engine/agents/claude.mjs";
import { numberProblems, numbersIn } from "../../engine/agents/numbers.mjs";
import { openSpend, worstPrice } from "../../engine/agents/spend.mjs";
import { open } from "./gate.mjs";
import { closest } from "./places.mjs";
import { shortage, wishOf } from "./wish.mjs";
import { AFTER, FORM_AFTER, formFor, rulesFor } from "./mind-prompt.mjs";

/** The illness words of engine/agents/check.mjs, which this page's release doesn't carry; a test compares the two. Not the gate: only a second look at what the model answered. */
export const ILL = /(?<!\p{L})(vomi\p{L}*|nause\p{L}*|rash\p{L}*|fever\p{L}*|diarrh\p{L}*|dizz\p{L}*|itch\p{L}*|swell\p{L}*|swollen|headache\p{L}*|pain\p{L}*|ache\p{L}*|cough\p{L}*|convuls\p{L}*|seizure\p{L}*|faint\p{L}*|unconscious\p{L}*|bleed\p{L}*|blood\p{L}*|weakness|drows\p{L}*|sleepy|sick\p{L}*|ill|illness|infection\p{L}*|hives|fi[eè]vre\p{L}*|douleur\p{L}*|toux|malade\p{L}*|bouton\p{L}*|ulti|bukhar|dast|dard|chakkar)(?!\p{L})/iu;
export const MODEL = "claude-haiku-5-5", LIMIT_MS = 5000, LOOK_MS = 8000, MAX_TOKENS = 1500;
/** Fixed sentences: where the model isn't asked, it can't get it wrong. */
export const SAID = {
  not_yet: "I can't look that up on the phone yet.",
  not_now: "I can't look that up right now.",
  no_answer: "Sorry, I can't answer that. You can report something, or ask for news of your own reports.",
  no_answer_figures: "Sorry, I can't answer that. You can report something, or ask for figures or for news of your own reports.",
  officer: "I'll pass that to your district officer, who decides.",
  only_own: "I can only ask the warehouse for places in your own area.",
  same: "What is new there?",
  other: "What is it about, and where?",
  take_back: "If the report is wrong, please say no.",
  own_area: "I can only tell you what is on record for your own area.",
  only_answer: "In this call I can only take your answer. To report something, please call the desk.",
  on_page: "I can only tell you what I've read to you. The whole report is in Campaign live.",
  danger: "If somebody is in danger, please get a health worker there now. Then please call the desk and report it.",
};
/** Questions about the desk itself. The answers stand here, checked against the engine (gate/rules, stock.request: always a person's yes), so the model only recognises the question. */
export const HOW = {
  out: {
    what_next: "I read your report back to you. After your yes it goes into Campaign live. If medicine has run out, the district officer decides whether the warehouse is asked.",
    who_decides: "Not me. For more medicine, the district officer decides whether the warehouse is asked.",
    who_you_are: "I'm the campaign desk, a computer voice, not a person. I take reports from the field.",
    what_you_can_do: "I can take a report, and tell you what became of your reports.",
  },
  in: {
    what_next: "If you say yes, the step I read to you goes ahead, unless something has changed. If you say no, it doesn't.",
    who_decides: "You do. I only take your answer.",
    who_you_are: "I'm the campaign desk, a computer voice, not a person. I'm calling about a report from your area.",
    what_you_can_do: "I can repeat the report, answer questions about it, and take your answer.",
  },
  passed: { what_next: "Your report is in Campaign live now. If medicine has run out, the district officer decides whether the warehouse is asked." },
  area: { what_you_can_do: "I can take a report, tell you what became of your reports, and say what is open in your area." },
  plain: { what_next: "There's nothing to decide in this call. The report stays on your page.", who_decides: "There's nothing to decide in this call." },
};
const REPORTED = /\bwhat\s+(?:did|have)\s+i\s+(?:just\s+|already\s+)?report(?:ed)?\b/i;
export class MindProblem extends Error { constructor(code, message) { super(message); this.name = "MindProblem"; this.code = code; } }
/** `answer`: what the model said, for the test set. It never goes into the log. */
const bad = (why, answer) => Object.assign(new MindProblem("bad_answer", why), { answer });

const words = (t) => [...String(t ?? "").matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu)].map((m) => ({ w: m[0].toLowerCase().replace(/['’]/g, ""), comma: /^\s*[,.;:!?]/.test(t.slice(m.index + m[0].length)) }));
const DENIES = /^(?:not|never|none|nobody|nothing|without|neither|nor|cannot|cant|dont|doesnt|didnt|isnt|arent|wasnt|werent|hasnt|havent|hadnt|wont|pas|jamais|nahi|nahin)$/;
/** A "No," in front is an answer; "no medicine" belongs to the report. */
const denial = (x) => DENIES.test(x.w) || (x.w === "no" && !x.comma);
/** The report is a part of what was said, in the same order, and no "not" was left out in the middle or right in front of it. */
export function spokenBy(report, text) {
  const r = words(report), t = words(text); if (!r.length) return false;
  for (let start = 0; start < t.length; start++) {
    if (t[start].w !== r[0].w || t.slice(Math.max(0, start - 3), start).some(denial)) continue;
    let at = start, ok = true;
    for (let i = 1; i < r.length && ok; i++) { let next = at + 1; while (next < t.length && t[next].w !== r[i].w) next++; ok = next < t.length && !t.slice(at + 1, next).some(denial); at = next; }
    if (ok) return true;
  }
  return false;
}
const GREETING = new Set("hello hi hey good morning afternoon evening desk campaign um uh hm yes yeah ok okay so well please thank thanks you i want would like to report".split(" "));
const left = (t) => words(t).filter((x) => !GREETING.has(x.w)).length;
const ASKING = new Set("how many much what which who when where is are was were do does did there still the a an of in at to and so please tell me they them it now that this for have has be been".split(" "));
/** Every word that carries the question also stands in what was read to them. */
const answered = (text, told) => { const from = new Set(words(told).map((x) => x.w)), of = words(text).filter((x) => !ASKING.has(x.w)); return of.length > 0 && of.every((x) => from.has(x.w)); };
/** A corrected report: only words of the draft and of the correction, and no "not" of the draft lost. If it holds little of the draft and nobody said no, it was one more sentence: then the draft stays in front of it. */
export function corrected(report, text, draft) {
  const r = words(report), d = words(draft), t = words(text), heard = new Set([...d, ...t].map((x) => x.w));
  if (!r.length || r.some((x) => !heard.has(x.w))) return null;
  const has = new Set(r.map((x) => x.w)), kept = d.filter((x) => has.has(x.w)).length / d.length;
  if (kept < 0.5 && !/^\W*(?:no|nope|wrong|not|that['’]?s (?:not|wrong))\b/i.test(text)) return spokenBy(report, text) ? `${draft.trim().replace(/[.!?…]*$/, ".")} ${report}` : null;
  return kept >= 0.5 && d.filter(denial).length > r.filter(denial).length ? null : report;
}

/** Every number in `say` stands in one of the sources, in digits or in words. A vague amount ("half", "dozens") only if a source has the same word. */
export function wrongNumbers(say, sources, numbers = []) {
  const known = numbersIn(sources), vague = new Set(known.filter((n) => n.value === null).map((n) => n.said.toLowerCase()));
  const facts = [...known.filter((n) => n.value !== null), ...numbers.map(Number).filter(Number.isFinite).map((value) => ({ value }))].map((n) => ({ value: n.value, unit: n.percent ? "percent" : "" }));
  // a tool's bare 81 may be spoken as "81 percent" only if its text says percent, so `numbers` alone never allows a percentage
  const left = [...vague].reduce((s, w) => s.replace(new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[^\p{L}\p{N}]/gu, "\\$&")}(?![\\p{L}\\p{N}])`, "giu"), " "), say).replace(/\b(?:one|a) moment\b|\bthe one\b|\bone (?:thing|more time|by one)\b|(?<=\p{L} )one(?=\s*(?:[.,;!?]|$))/giu, " ");
  return numberProblems(left, facts);
}

const DEED = /\b(pass(?:ed|ing)? (?:\w+ ){0,3}(?:on|along)|approv(?:e|ed|ing)|reject(?:ed|ing)?|sen[dt]|sending|forward(?:ed|ing)?|inform(?:ed|ing)?|notif(?:y|ied)|alert(?:ed|ing)?|t(?:old|elling) (?:the|your|them)|order(?:ed|ing)|dispatch(?:ed|ing)?|deliver(?:ed|ing)|cancel(?:l?ed|ling)?|record(?:ed|ing)|noted|logged|register(?:ed|ing)|sav(?:ed|ing)|stored|written down|taken care of|on (?:its|their|the) way|(?:is|it['’]s|all|been) done)\b/gi;
const ABLE = /\b(?:can['’]?t|cannot|can not|not able|unable|not allowed|(?:i|we) don['’]?t)\b/i, MINE = /\b(?:i|we|i['’](?:ve|ll|m)|we['’](?:ve|ll|re)|let me)\b/i;
const NOT_DONE = /\b(?:whether|not|never|nobody|no one|nothing|(?:has|have|was|were|is|are)n['’]t)(?: \w+){0,5} $|\bno (?!doubt|problem|worry|worries)\w+ (?:has|have|was|were)(?: been)? $/i; // "it has not been sent yet"
/** A sentence that claims a deed: always wrong about the desk itself, and about others only if a tool or the report on the phone says so in that word. */
/** Without what somebody is quoted with: "The warehouse has approved this" in a report is what a person wrote, and proves nothing. */
const unquoted = (t) => t.replace(/"[^"\n]*(?:"|$)/gm, " ").replace(/[“„][^”“\n]*(?:[”“]|$)/gm, " ");
export function claims(say, sources = "") {
  const from = unquoted(sources).toLowerCase();
  for (const s of say.split(/(?<=[.!?])\s+/)) {
    for (const m of s.matchAll(DEED)) {
      const before = s.slice(0, m.index); if (NOT_DONE.test(before) || (/\breport\b[^.]*$/i.test(before) && /^sent$/i.test(m[0]) && /^ (?:in )?(?:by|at|from)\b/i.test(s.slice(m.index + m[0].length)))) continue; // "the report sent by a field supervisor" is what happened, not a deed
      const can = ABLE.exec(before); if (can && !MINE.test(before.slice(can.index + can[0].length))) continue; // "I can't approve or send that"
      if (MINE.test(before) || !from.includes(m[0].toLowerCase())) return m[0];
    }
  }
  return null;
}

/** A name in the middle of a sentence that is none of their places, doesn't sound like one and stands in nothing they may see: another area. */
export const elsewhere = (text, places, known) => { const names = [...text.matchAll(/(?<=[\p{L}\p{N},] )\p{Lu}\p{Ll}{3,}/gu)].map((m) => m[0]).filter((w) => !/^(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day$|^(?:January|February|March|April|June|July|August|September|October|November|December|Campaign|Hello|Please|Thanks)$/.test(w) && !known.includes(w)); return names.length > 0 && !places.some((p) => text.includes(p)) && !names.some((n) => closest(`in ${n}`, places).place); };
/** What the reports don't hold is said only to somebody who asked for it. */
export function onlyAsked(say, text) {
  const drop = [[/\bnot (?:a|the|any) (?:team|person|name)|\bno names?\b|n['’]t (?:name|say who)/i, /\bteam|\bnames?\b|\bwhich person\b|\bcalled\b/i], [/n['’]t (?:say|know) how much|\bnot say how much/i, /\bhow much\b|\bhow many (?:doses|boxes|tablets|packs)\b|\bneed/i], [/\bto report something\b/i, /\breport\b/i]].filter(([, asked]) => !asked.test(text)).map(([x]) => x);
  return say.split(/(?<=[.!?])\s+/).filter((s, i) => i === 0 || !drop.some((x) => x.test(s))).join(" ");
}
/** "The report doesn't say how many": only true if the whole report was looked at. The desk reads out a part of it, and some words it may not pass on. How much is needed, teams and names are never in it (lib/reports.mjs). */
export const missing = (say) => /\b(?:reports?|it|they|supervisors?|nobody|no one)\b[^.!?]{0,60}\b(?:(?:doesn|don|didn)['’]?t|does not|do not|did not|never)\s+(?:\w+\s+)?(?:say|said|mention|tell|give|state|include|specify|know)\b|\b(?:no|nobody|none)\b[^.!?]{0,40}\b(?:in the reports?|(?:was|were|is|are) (?:given|mentioned|reported|stated))\b/i.test(say) && !/\bhow much\b|\bteams?\b|\bnames?\b/i.test(say);
const WITHHELD = /only in Campaign live|about somebody's health/i;
/** Only an answer to "Is it about ...?", with nothing in it to report. */
const SAME = /^\W*(?:(?:yes|yeah|yep|no|right|exactly)\W+)*(?:(?:it|that)(?:['’]s| is) )?(?:about )?(?:(the same)(?: (?:one|thing|matter|report|place))?|something else|another (?:one|thing|matter))\W*$/i;
const TAKE_BACK = /\b(?:forget|never ?mind|cancel|drop|leave (?:it|that)|take (?:it|that) back)\b/i;
const OLD = /^\W*(?:i|we) (?:have |had )?(?:called|reported|told you)\b/i; // "I called about the medicine, is something being done?" is only a question
const NEXT = /\b(?:next|now|then|after|happens?|if i|go(?:es|ing)? on)\b/i;
/** Several places in one answer: what a sentence says was done in a place stands in a line about that place. */
export function mixedUp(say, quoting, places) {
  const lines = quoting.map(unquoted);
  return say.split(/(?<=[.!?;])\s+/).some((s) => { const at = places.filter((p) => s.includes(p)); return at.length === 1 && [...s.matchAll(DEED)].some((m) => !NOT_DONE.test(s.slice(0, m.index)) && !lines.some((l) => l.includes(at[0]) && l.toLowerCase().includes(m[0].toLowerCase()))); });
}
/** Without one of these words nobody asks for their own report: "Is there any medicine left?" */
const OWN = /\b(?:my|mine|our|ours|i|we|me|us|reports?|reported|calls?|called)\b/i;
const OFFERS = /\b(?:figures?|numbers|statistics|coverage)\b/i;
/** What is wrong with a sentence of the model, or null. */
const fault = (say, source, numbers, facts) => (say.length > 400 ? "too long" : wrongNumbers(say, source, numbers).length ? "a number nobody gave" : /\b(?:can['’]?t|cannot|can not|not able to) (?:\w+ ){0,2}pass\b/i.test(say) ? "the desk does pass reports on" : claims(say, facts) ? "claims a deed" : null);

const asks = (t) => /\?/.test(t) || /^\W*(?:(?:ok|okay|so|and|please|hello|hi|desk)\W+)*(?:how|what|which|who|when|where|why|is|are|do|does|did|can|could|has|have|should|will|tell me)\b/i.test(t);
const DANGER = new RegExp(`${ILL.source}|\\b(?:wak|breath|chok|collaps|shak|fits?\\b|dying|dead|die[ds]?\\b|danger|emergency|help)`, "iu");
const flat = (x) => (x === null || x === undefined ? "" : typeof x === "object" ? Object.values(x).map(flat).join("\n") : String(x));
const CODE = { slow: "slow", budget: "spent", nonsense: "bad_answer" };

/**
 * tools: { figures?: { tool: { name, description, input_schema }, ask(input, { signal }) }, reports?({}, { signal }) }, both -> { ok: true, text, numbers } or { ok: false, say }. The text of reports has one report a line, the latest first.
 * area?({}, { signal }), the same form: how things stand in their area, lib/context.mjs.
 * turn() takes decides: whether the open question of the desk's own call is a step the person can say yes or no to. Without it the words of the question tell.
 * turn() also takes caller { role, places }, campaign and known (lib/context.mjs at the start of the call), each may be missing. They help to understand; what became of something is always looked up afresh.
 * tools.warehouse: true if this person may ask the warehouse. warehouse in the answer: lib/wish.mjs, null if nobody wished for it; `say` never claims that something was sent.
 * They belong to one person, so turn({ …, tools }) brings them for the caller; the ones given here are for calls without a person, as in the test set.
 * spendFile: the call desk's own record of costs, an existing file. client and sdk are for tests.
 */
export function makeMind({ key, model = MODEL, spendFile, dayUsd = 3, tools: shared = {}, log = () => {}, limitMs = LIMIT_MS, lookMs = LOOK_MS, thinking = model === MODEL ? { type: "disabled" } : undefined, client, sdk, check } = {}) {
  let spend = null, off = null, brain = null;
  if (!key && !client) off = "no key"; else try { spend = openSpend(spendFile, { limit: dayUsd }); } catch { off = "no record of costs"; }
  const load = () => brain ??= (async () => { sdk ??= (await import("@anthropic-ai/sdk")).default; return claude({ sdk, client: client ?? new sdk({ apiKey: key, authToken: null, maxRetries: 0 }), model }); })();

  /** The time for the model runs only while the model is asked, not during a look-up. */
  const warmed = new Map(), clocks = new WeakMap(), clock = {
    start(signal) { const c = clocks.get(signal); c.from = performance.now(); c.timer = setTimeout(c.over, c.left); },
    stop(signal) { const c = clocks.get(signal); clearTimeout(c.timer); c.left = Math.max(0, c.left - (performance.now() - c.from)); },
  };
  /** One paid call. Its worst price is written down before it, the real one afterwards. */
  async function ask(system, schema, input, signal, bill) {
    const m = await load(), content = JSON.stringify(input), worst = worstPrice(model, { system, content, schema }, MAX_TOKENS), id = spend.reserve(model, worst);
    try { const { json, use } = await m.ask({ system, content, schema, maxTokens: MAX_TOKENS, signal, thinking }); spend.settle(id, use.usd); bill.usd += use.usd; return json; }
    catch (e) { const usd = e?.use?.usd; if (Number.isFinite(usd)) spend.settle(id, usd); bill.usd += Number.isFinite(usd) ? usd : worst; throw e; }
  }

  /** The look-up has a time of its own. If it fails or takes too long, the report beside it still counts. */
  async function look(tool, input, signal) {
    clock.stop(signal); const own = new AbortController(), over = () => own.abort(), timer = setTimeout(over, lookMs); signal.addEventListener("abort", over, { once: true });
    try { return await Promise.race([tool(input, { signal: own.signal }), new Promise((ok) => own.signal.addEventListener("abort", () => ok(null), { once: true }))]); }
    catch { return null; } finally { clearTimeout(timer); signal.removeEventListener("abort", over); clock.start(signal); }
  }

  async function think({ kind, text, turns = [], draft = null, brief = null, decides = null, places: given = [], caller = null, campaign = null, known = null, tools = shared }, signal, bill) {
    const places = [...new Set([...(caller?.places ?? []), ...given].map((p) => String(p).split("/").at(-1)))]; // names, as people say them
    const out = kind === "out", past = turns.slice(-8).map((t) => ({ who: t.who, text: String(t.text).slice(0, 600) }));
    if (past.at(-1)?.who === "caller" && past.at(-1).text === text) past.pop();
    const around = { ...(caller?.role && { their_role: caller.role }), ...(campaign && { campaign }), ...(known && { on_record: known }) }, area = Boolean(tools.area);
    let a = await ask(rulesFor(kind, tools.figures?.tool, area), formFor(kind, tools.figures?.tool, OWN.test(text), true, area), { ...around, conversation: past, own_places: places.slice(0, 40), ...(out ? { draft: draft || "" } : { on_the_phone: brief }), just_said: text }, signal, bill);
    if (!out && !a.urgent && a.look_up === "none" && !tools.figures && missing(a.say) && !answered(text, flat(brief))) a.look_up = "figures"; // first look at the reports themselves
    const said = [text, draft, ...past.filter((t) => t.who === "caller").map((t) => t.text)].filter(Boolean).join("\n"), asked = !out && a.look_up === "figures" && !a.urgent; let told = out ? "" : flat(brief);
    if (asked && tools.reports) told = [told, (await look(tools.reports, {}, signal))?.text].filter(Boolean).join("\n"); // the reports behind the call, in the people's own words
    if (asked && answered(text, told)) // it stands in the report they are deciding about, so a figure of the whole campaign would be a wrong answer
      a = await ask(rulesFor(kind, null), formFor(kind, null, false, false), { ...around, conversation: past, own_places: places.slice(0, 40), on_the_phone: brief, in_the_reports: told, just_said: text }, signal, bill);
    const urgent = a.urgent === true && (!asks(text) || DANGER.test(text)); // "Which teams?" is no danger, whatever was said before it
    // A wish for the warehouse. Whoever may not ask it says it as a report, and the district officer decides.
    const wish = out && !urgent ? wishOf(a.warehouse?.wish === "none" && a.report && shortage(a.report) ? { ...a.warehouse, wish: "shortage" } : a.warehouse, { text, earlier: [draft, ...past.map((t) => t.text).reverse()].filter(Boolean).join("\n"), places, outside: () => elsewhere(text, places, "") }) : null, may = tools.warehouse ?? !/supervisor/i.test(caller?.role ?? "");
    if (wish?.outside) return { kind: a.kind, report: null, urgent, say: SAID.only_own, end: false };
    if (wish && !may && a.warehouse.wish !== "shortage" && !draft) return { kind: "report", report: text, urgent, say: SAID.officer, end: false };
    const warehouse = wish && may ? wish : undefined;
    if (warehouse && !a.report.trim()) return { kind: a.kind, report: null, urgent, say: null, end: false, warehouse };
    const same = out && !draft && SAME.exec(text); if (same) return { kind: "other", report: null, urgent: false, say: same[1] ? SAID.same : SAID.other, end: false };
    let report = null, say = a.say.trim() || null; const source = [said, told, known, campaign].filter(Boolean).join("\n");

    if (out && a.report.trim()) {
      report = a.report.trim();
      if (draft) { report = corrected(report, text, draft); if (!report && TAKE_BACK.test(text)) return { kind: a.kind, report: null, urgent: false, say: SAID.take_back, end: false }; if (!report) throw bad("report: not the words of the caller", a.report); }
      else if (!spokenBy(report, text)) throw bad("report: not the words of the caller", a.report);
      else if (!warehouse && !asks(text) && left(text) - left(report) > 3) report = text; // no question in it, and yet more than a greeting is missing: then all of it counts
      if (report === draft) report = null;
      else if (OLD.test(report) && asks(text) && ["last_report", "certain_report", "area"].includes(a.look_up)) { report = null; a.kind = "question"; }
    }
    if (out && !report && !draft && (["report", "both", "correction"].includes(a.kind) || urgent || (ILL.test(text) && !asks(text)))) throw bad("report: missing");
    if (urgent && (report || !out)) return { kind: a.kind, report, urgent, warehouse, say: out ? null : SAID.danger, end: false }; // nothing else is said beside a danger

    if (!out && /\bif i (?:say|press|answer) (?:yes|no)\b/i.test(text)) a.look_up = "what_next";
    else if (a.look_up === "what_next" && !NEXT.test(text)) a.look_up = area ? "area" : "certain_report"; // "Did anybody approve it?" asks about something certain
    if (out && a.look_up === "none" && REPORTED.test(text)) a.look_up = "last_report"; // "What did I report today?" is looked up, even if the model overlooks it
    if (!out && a.look_up === "who_decides" && !/\b(?:decid\w*|decision|approv\w*|allow\w*|answer\w*|yes|no|my|me|i)\b/i.test(text)) a.look_up = "certain_report"; // "Who said that?" asks who reported it
    if (a.look_up === "who_you_are" && !/\b(?:you|this|speaking|calling|there)\b/i.test(text)) a.look_up = out && area ? "area" : "certain_report"; // "Who said that?" asks about the report
    const passed = turns.some((t) => t.who === "desk" && /\bPassed on\./.test(t.text)), how = !out && !(decides ?? /yes or no/i.test(told)) && HOW.plain[a.look_up] ? HOW.plain[a.look_up] : (out && !draft && passed && HOW.passed[a.look_up]) || (out && area && HOW.area[a.look_up]) || HOW[kind][a.look_up];
    if (how) return { kind: a.kind, report, urgent, warehouse, say: how, end: false, tool: a.look_up };
    if (a.look_up !== "none") {
      const figure = a.look_up === "figures", tool = figure ? tools.figures?.ask : a.look_up === "area" ? tools.area : tools.reports;
      if (!tool) return { kind: a.kind, report, urgent, warehouse, say: SAID.not_yet, end: false };
      if (figure && !a.figures) throw bad("figures: not filled in");
      const r = await look(tool, figure ? a.figures : {}, signal);
      if (!r?.ok) return { kind: a.kind, report, urgent, warehouse, say: r?.say || SAID.not_now, end: false, tool: a.look_up };
      const known = String(r.text ?? "").trim(); if (!known) return { kind: a.kind, report, urgent, warehouse, say: SAID.not_now, end: false, tool: a.look_up };
      // Said as it came: a figure, and the latest report, which is the first line. Only a search among several reports is worded by the model.
      const lines = known.split("\n").filter((x) => x.trim());
      if (a.look_up === "area" && elsewhere(text, places, known)) return { kind: a.kind, report, urgent, warehouse, say: SAID.own_area, end: false, tool: a.look_up };
      if (figure || (a.look_up === "last_report" && !places.some((p) => text.includes(p) && !lines[0].includes(p))) || (lines.length === 1 && a.look_up !== "area")) return { kind: a.kind, report, urgent, warehouse, say: figure ? known : lines[0].trim(), end: false, tool: a.look_up };
      const line = lines.find((x) => places.some((p) => text.includes(p) && x.includes(p))) ?? lines[0]; // if the wording fails, one report as it came: it names its own time and place
      try { say = (await ask(AFTER, FORM_AFTER, { just_said: text, own_places: places.slice(0, 40), ...(report && { already_taken_down: report }), conversation: past.slice(-3), looked_up: known }, signal, bill)).say.trim(); } catch (e) { if (signal.aborted) say = ""; else throw e; }
      // from here on only the answer counts, not what the caller believes
      if (!say || fault(say, known, r.numbers ?? [], known) || mixedUp(say, lines, places) || places.some((p) => say.includes(p) && !known.includes(p))) say = line.trim();
      return { kind: a.kind, report, urgent, warehouse, say, end: false, tool: a.look_up };
    }
    if (!out && say) say = onlyAsked(say, text);
    if (!out && say && missing(say) && (!asked || WITHHELD.test(told))) say = (answered(text, told) && !missing(say.split(/(?<=[.!?])\s+/)[0]) && say.split(/(?<=[.!?])\s+/).filter((s) => !missing(s)).join(" ")) || SAID.on_page; // what was asked was read out: the answer stays, the claim goes
    if (!out && say && brief?.question) { const open = new Set(brief.question.split(/(?<=[.!?])\s+/)); say = say.split(/(?<=[.!?])\s+/).filter((s) => !open.has(s)).join(" ") || say; } // the desk asks its open question again by itself
    const wrong = say ? fault(say, source, [], told) : null, sorry = tools.figures ? SAID.no_answer_figures : SAID.no_answer;
    if (!wrong && say && !tools.figures && OFFERS.test(say) && !OFFERS.test(told)) say = report ? null : sorry; // it can't look them up
    if (wrong) {
      if (report) say = null; // the report counts, and it is right
      else if (out && (a.kind === "question" || (a.kind === "other" && asks(text)))) say = sorry; // a question must not end up as a report
      else if (!out && !asks(text)) say = SAID.only_answer; // somebody told us something: they must hear that it wasn't taken down
      else throw bad(`say: ${wrong}`, say);
    }
    if (!out && say && !asks(text) && /\b(?:thanks|thank you|got it|good to know)\b/i.test(say) && !/\bcall the desk\b/i.test(say) && left(text) > 3) say = SAID.only_answer; // it sounds as if it had been taken down
    const end = a.end === true && !report && a.look_up === "none" && !asks(text);
    if (!report && !say && !end) { if (draft && TAKE_BACK.test(text)) say = SAID.take_back; else if (out && a.kind === "question") say = sorry; else throw bad("nothing to do"); }
    return { kind: a.kind, report, urgent, warehouse, say, end, tool: a.look_up === "none" ? undefined : a.look_up };
  }

  return {
    ready: () => { try { return !off && spend.spent() < dayUsd; } catch { return false; } },
    /** -> { report, urgent, say, end, warehouse, ms, usd }, or throws { code: "slow" | "spent" | "failed" | "bad_answer" | "withheld" }. The log gets the kind, time and price, never words. */
    async turn(all) {
      const input = open(all, check); if (!input) { log({ what: "mind", call: all.kind, failed: "withheld" }); throw Object.assign(new MindProblem("withheld", "These words may be about somebody's health."), { ms: 0, usd: 0 }); }
      const from = performance.now(), bill = { usd: 0 }, stop = new AbortController(), { signal } = stop, over = () => stop.abort();
      clocks.set(signal, { over, left: limitMs }); clock.start(signal);
      input.signal?.addEventListener("abort", over, { once: true }); if (input.signal?.aborted) over();
      const done = (x) => ({ ms: Math.round(performance.now() - from), usd: bill.usd, ...x });
      try {
        if (off) throw new MindProblem("failed", off);
        if (signal.aborted) throw new MindProblem("slow", "The call went on without this turn.");
        const late = new Promise((_, no) => signal.addEventListener("abort", () => no(new MindProblem("slow", "The time for this turn is over.")), { once: true }));
        const { kind, tool, warehouse = null, ...r } = await Promise.race([think(input, signal, bill), late]);
        log({ what: "mind", call: input.kind, kind, tool, ...(warehouse && { warehouse: true }), ...done({}) }); return { ...r, warehouse, ...done({}) };
      } catch (e) {
        const code = signal.aborted ? "slow" : e instanceof MindProblem ? e.code : CODE[e?.code] ?? "failed", why = e instanceof MindProblem ? e.message : e?.code ?? e?.name;
        log({ what: "mind", call: input.kind, failed: code, why, ...done({}) });
        throw Object.assign(new MindProblem(code, String(why)), { answer: e?.answer, ...done({}) });
      } finally { clock.stop(signal); input.signal?.removeEventListener("abort", over); }
    },
    /** Loads the model's library and prepares the forms; four short paid calls, about 0.001 USD. A form the service hasn't seen lately takes several seconds the first time. Called when the page opens or it rings, so that nobody waits for that. Every form once in 12 hours; a failure doesn't matter. */
    async warm(tools = shared) {
      if (off) return; const tool = tools.figures?.tool;
      await Promise.all(["out", "in"].flatMap((kind) => [true, false].map(async (own) => {
        const form = formFor(kind, tool, own, true, Boolean(tools.area)), name = JSON.stringify(form); if (Date.now() - (warmed.get(name) ?? -Infinity) < 12 * 3600_000) return; warmed.set(name, Date.now());
        const bill = { usd: 0 }, stop = new AbortController(), timer = setTimeout(() => stop.abort(), 30_000);
        try { await ask("Fill in the form with nothing.", form, {}, stop.signal, bill); log({ what: "mind", warm: kind, usd: bill.usd }); } catch { warmed.delete(name); } finally { clearTimeout(timer); }
      })));
    },
    close: () => spend?.close(),
  };
}
