// Reads and checks the rules. Every mistake is found at the start, with the file, the rule and the reason.
import { FREE_TEXT, freeText } from "../core/event.mjs";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import Ajv from "ajv";
import { TYPES } from "../core/event.mjs";
import { factsIn, matters, patterns } from "../agents/patterns.mjs";
import { LEVELS } from "./actions.mjs";
import { readYaml } from "./yaml.mjs";
import { WORD_LISTS } from "./words.mjs";
import { shown } from "./texts.mjs";

/** What a person reports or answers. A rule on these needs `if_unsure`, so that a report never vanishes. */
/** The types made for what a person reports. The ordinary rules work with these. */
/** What a person proposes by hand isn't a report: no ordinary rule acts on it. Its text gets the health question like any other text (`type: "*"`). */
export const REPORTS = new Set([...FREE_TEXT].filter((t) => t !== "proposal.made"));
export const isReport = (e) => REPORTS.has(e.type) && (e.actor.kind === "person" || freeText(e) !== null);
/** Did a person write something here, whatever the type and whoever delivered it? Then it gets the health question, and somebody hears of it (CONTRACT.md, 58).
 *  In any other type the event stays a record for the ordinary rules: a figure with a note is no report that the figures could contradict. */
export const isWritten = (e) => isReport(e) || freeText(e) !== null;
/** `type: "*"`: every other type in which somebody wrote something. Only for the health question. */
/** What an officer said in the desk's call beyond their answer (CONTRACT.md, 68): only the rules about somebody's health look at it. */
export const inCall = (e) => e.type === "reply.received" && e.source === "capture" && e.data?.channel === "call";
export const appliesTo = (rule, e) => (inCall(e) && !rule.words ? false : rule.when.type === "*" ? !REPORTS.has(e.type) && freeText(e) !== null : rule.when.type === e.type);
export const COMPARE = { "<": (a, b) => a < b, "<=": (a, b) => a <= b, ">": (a, b) => a > b, ">=": (a, b) => a >= b, "=": (a, b) => a === b, "!=": (a, b) => a !== b };
const PLACES = ["event.place", "event.ward", "event.district", "event.state"];
const text = { type: "string", minLength: 1, maxLength: 480 }, some = { type: "string", minLength: 1 };
const object = (required, properties) => ({ type: "object", additionalProperties: false, required, properties });
/** One pattern, or several: the first whose facts are known. */
const sentence = { oneOf: [some, { type: "array", minItems: 2, items: some }] };
const action = object(["do"], { do: some, to: { type: "string", pattern: "^(agent\\.reports_to|role\\.[a-z_]+)$" }, level: { enum: LEVELS }, text, pattern: sentence, always: { type: "boolean" }, with: { type: "object" } });
const rule = object(["id", "title", "when", "actions"], {
  id: { type: "string", pattern: "^[a-z0-9-]{3,60}$" }, title: some, text,
  when: object(["type"], { type: some, each: { enum: ["state", "district", "ward"] } }),
  check: { type: "array", items: object(["fact", "for", "is", "value"], { fact: some, for: { enum: [...PLACES, "event.chain"] }, is: { enum: Object.keys(COMPARE) }, value: { type: ["number", "string", "boolean"] }, otherwise: { const: "skip" } }) },
  judge: object(["question"], { question: some, if_no: text, if_no_pattern: some }),
  matter: { enum: Object.keys(matters) },
  words: { enum: WORD_LISTS }, urgent: { type: "boolean" },
  handle: some, as: object(["role", "place"], { role: some, place: some }),
  actions: { type: "array", minItems: 1, items: action }, if_unsure: { type: "array", minItems: 1, items: action },
  reports_per_hour: { type: "integer", minimum: 1, maximum: 20 }, // for one place; without it 3 (limits.mjs)
  // hours: from the first report. after_answer_minutes: once its request is answered or has run out, this counts instead, from then on. For a demo where several people try the same place.
  once_per: object(["place", "hours"], { place: { type: "boolean" }, hours: { type: "number", exclusiveMinimum: 0 }, after_answer_minutes: { type: "number", exclusiveMinimum: 0 } }),
});
const ajv = new Ajv({ allErrors: true, strict: false, allowUnionTypes: true }), check = ajv.compile({ type: "array", items: rule });
/** limits.yaml, if the folder has one: how much may happen in an hour, instead of the usual limits. There is no setting for messages about somebody's health. */
const LIMITS = "limits.yaml", checkLimits = ajv.compile(object([], { messages_per_person: { type: "integer", minimum: 1, maximum: 20 }, actions_per_agent: { type: "integer", minimum: 1, maximum: 60 } }));
/** calls.yaml: how many different people must have called from a district within how many minutes, before its officer is rung (collect.mjs). Read only while the engine has a call line. */
const CALLS = "calls.yaml", checkCalls = ajv.compile(object(["callers", "minutes"], { callers: { type: "integer", minimum: 1, maximum: 20 }, minutes: { type: "integer", minimum: 1, maximum: 30 } }));
export const placeholders = (t) => [...String(t ?? "").matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]);

/** -> { list, get(id), files: [{ file, hash }] }, or an error that names every mistake. */
export function loadRules({ dir = join(import.meta.dirname, "rules"), actions, directory, factNames, agents, withCalls = false }) {
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f) && (withCalls || f !== CALLS)).sort().map((f) => readYaml(join(dir, f)));
  const problems = [], byId = new Map();
  const faultsOf = (file, errors) => errors.map((e) => `${file}: ${e.instancePath.slice(1).replaceAll("/", " > ") || "the file"} ${e.message}${e.params.additionalProperty ? ` (${e.params.additionalProperty})` : ""}`); let limits = {}, calls = null;
  for (const { file, data } of files) {
    if (file === LIMITS) { if (checkLimits(data)) limits = data; else problems.push(...faultsOf(file, checkLimits.errors)); continue; }
    if (file === CALLS) { if (checkCalls(data)) calls = data; else problems.push(...faultsOf(file, checkCalls.errors)); continue; }
    if (!check(data)) { problems.push(...faultsOf(file, check.errors)); continue; }
    for (const r of data) {
      problems.push(...faults(r, { actions, directory, factNames, agents }).map((t) => `${file}: ${r.id}: ${t}`));
      if (byId.has(r.id)) problems.push(`${file}: there are two rules called "${r.id}"`);
      byId.set(r.id, Object.freeze(r));
    }
  }
  if (problems.length) throw new Error(`The rules can't be used:\n- ${problems.join("\n- ")}`);
  return { limits, calls, list: [...byId.values()], get: (id) => byId.get(id), files: files.map(({ file, hash }) => ({ file, hash })) };
}

function faults(r, { actions, directory, factNames, agents }) {
  const out = [], facts = new Set(factNames), none = !r.handle || r.handle === "none";
  const roles = new Set(directory.roles().map((x) => x.id));
  if (r.when.type !== "*" && !TYPES.has(r.when.type)) out.push(`there is no event type "${r.when.type}"`);
  if (r.when.each && r.when.type !== "clock.hour") out.push(`"each" works only with clock.hour`);
  if (r.when.type === "clock.hour" && !r.when.each) out.push("a rule on clock.hour needs `each`");
  if (r.when.type === "*" && (r.words !== "health" || r.check || r.when.each)) out.push("a rule for every type (`*`) is only possible with `words: health` and without `check` or `each`");
  if ((REPORTS.has(r.when.type) || r.when.type === "*") && !r.if_unsure) out.push("a rule on something a person reported needs `if_unsure`");
  if (r.words && !REPORTS.has(r.when.type) && r.when.type !== "*") out.push("`words` works only on what a person wrote");
  if (aboutHealth(r) && !r.urgent) out.push("this rule is about somebody's health, so it needs `urgent: true`");
  // The way past the limits is only for telling somebody responsible, and for our own lists.
  if (r.urgent && [...r.actions, ...(r.if_unsure ?? [])].some((a) => actions.get(a.do)?.reaches && (a.do !== "message.staff" || !["agent.reports_to", "role.district", "role.state"].includes(a.to)))) out.push("an urgent rule may only send a message.staff, to agent.reports_to, role.district or role.state");
  if (r.urgent && r.once_per) out.push("an urgent rule can't have `once_per`");
  for (const c of r.check ?? []) if (!facts.has(c.fact)) out.push(`there is no fact "${c.fact}"`);
  if (none && !r.as) out.push("without an agent the rule needs `as`");
  if (!none && !agents.some((a) => a.id === r.handle || a.kind === r.handle)) out.push(`there is no agent and no kind "${r.handle}"`);
  if (r.as && !roles.has(r.as.role)) out.push(`there is no role "${r.as.role}"`);
  if (r.as && !PLACES.includes(r.as.place) && !directory.knows(r.as.place)) out.push(`\`as\` names the unknown place "${r.as.place}"`);
  const lists = [["actions", r.actions, none], ["if_unsure", r.if_unsure ?? [], false]];
  for (const [name, list, needsText] of lists) for (const a of list) {
    if (!actions.get(a.do)) out.push(`${name}: there is no action "${a.do}"`);
    if (a.to?.startsWith("role.") && !roles.has(a.to.slice(5))) out.push(`${name}: there is no role "${a.to.slice(5)}"`);
    const def = actions.get(a.do);
    if (def?.reaches && a.to?.startsWith("role.") && !def.recipients.includes(a.to.slice(5))) out.push(`${name}: "${a.do}" may not reach the role "${a.to.slice(5)}"`);
    if (a.always && !a.text && !a.pattern) out.push(`${name}: "always" needs a text or a pattern`);
    if (a.pattern) out.push(...patternFaults(a, name));
    if (needsText && !a.text && !a.pattern && !r.text) out.push(`${name}: "${a.do}" needs a text`);
  }
  if (r.judge?.if_no_pattern) out.push(...patternFaults({ do: "message.staff", pattern: r.judge.if_no_pattern, text: r.judge.if_no }, "if_no"));
  for (const t of [r.text, r.judge?.if_no, ...[...r.actions, ...(r.if_unsure ?? [])].map((a) => a.text)]) for (const p of placeholders(t))
    if (!["place", "date"].includes(p) && !(p.startsWith("fact:") && facts.has(p.slice(5)))) out.push(`the text has the unknown placeholder {${p}}`);
  return out;
}
export const patternsOf = (a) => [a.pattern ?? []].flat();
const plain = (id) => !factsIn(id).length;
/** A sentence from agents/patterns.yaml in place of `text`, so that the message comes in the recipient's language. */
function patternFaults(a, list) {
  const out = [], ids = patternsOf(a);
  for (const id of ids) {
    const p = patterns.find((x) => x.id === id);
    if (!p) { out.push(`${list}: there is no sentence pattern "${id}"`); continue; }
    if (!p.use.includes(a.do) || (p.unknown?.length && ids.length < 2)) out.push(`${list}: the pattern "${id}" doesn't fit "${a.do}"`);
    if (/\{(count|list)\}/.test(`${p.says.en} ${p.asks?.en ?? ""}`)) out.push(`${list}: the pattern "${id}" is only for the gate's own messages`);
  }
  if (a.text) out.push(`${list}: either a text or a pattern`);
  if (!out.length && (list !== "actions" || a.always) && !ids.some(plain)) out.push(`${list}: the last pattern must do without facts, because they may not be known here`);
  return out;
}
/** The facts without which an entry has no true sentence. If one is missing, the rule counts as unsure. */
export const patternFacts = (r) => r.actions.filter((a) => a.pattern && !patternsOf(a).some(plain)).flatMap((a) => factsIn(patternsOf(a)[0]));

/** The entries of a rule by list. `if_no`: a judge said no to a person's report; the boss sees that on the page, and nothing is sent. */
export const entriesOf = (rule, list) => (list !== "if_no" ? rule?.[list] ?? []
  : [{ do: "message.staff", to: "agent.reports_to", level: "alert", ...(rule.judge.if_no_pattern ? { pattern: rule.judge.if_no_pattern } : { text: rule.judge.if_no ?? `A message about {place} came in on {date}. The answer to this question was read as "no": ${rule.judge.question.replace(/[{}]/g, "")} Please read it if that seems wrong.` }) }]);
/** The facts a rule needs: for its checks and for its texts. */
export const factsNeeded = (r) => [...new Set([...(r.check ?? []).map((c) => c.fact), ...[...r.actions, ...(r.if_unsure ?? [])].flatMap(patternsOf).flatMap(factsIn), ...[r.text, r.judge?.if_no, ...[...r.actions, ...(r.if_unsure ?? [])].map((a) => a.text)].flatMap(placeholders).filter((p) => p.startsWith("fact:")).map((p) => p.slice(5))])];

const SAID = { "<": "less than", "<=": "at most", ">": "more than", ">=": "at least", "=": "exactly", "!=": "anything but" };
/** Why a rule fits or doesn't, for people: "Stock left: 12 doses. The rule looks for less than 50." */
export const whyOf = (rule, facts) => (rule.check ?? []).map((c) => { const f = facts.find((x) => x.fact === c.fact); return `${f?.label ?? c.fact}: ${shown(f)}. The rule looks for ${typeof c.value === "boolean" ? (c.value === (c.is === "=") ? "yes" : "no") : `${SAID[c.is]} ${c.value}`}.`; }).join(" ") || [`${rule.title}.`, ...factsNeeded(rule).map((n) => facts.find((x) => x.fact === n)).filter(Boolean).map((f) => `${f.label}: ${shown(f)}.`)].join(" ");
/** The usual limits don't hold these back, so such a rule must say `urgent`, and the pages put them first. */
export const aboutHealth = (rule) => rule.words === "health" || rule.when.type === "side_effect.reported";
