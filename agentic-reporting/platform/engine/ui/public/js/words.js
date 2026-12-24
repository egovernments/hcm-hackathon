// Events in plain words. The only file that knows event types; no other page shows a type, a code or an id.
import { moment, day, clock } from "./time.js";
import { isPreview } from "./sending.js";
import { UNSURE, aboutHealth, asksHealth, byAsked, byPhone, careOf, healthOpen, isSeen } from "./health.js";
export { aboutHealth, byAsked, byPhone, HEALTH, healthOpen, notAnswered } from "./health.js";

/** Counts belong in "Today so far", not in the list of what is happening. */
export const COUNTS = new Set(["delivery.recorded_batch", "visit.recorded_batch", "stock.received", "stock.level", "sync.up", "sync.down", "login",
  "clock.hour", "clock.changed", "rules.changed", "engine.started", "engine.heartbeat", "engine.mode_changed"]);

/** The kinds of a report by phone, as a title. */
export const CALL_KIND = { shortage: "Medicine running out", refusal: "People refusing", health: "Side effect or illness", data: "Phone or data problem", other: "Something else" };
/** The same inside a sentence. "other" says nothing a reader could use, so the line stays without it. */
const CALL_ABOUT = { shortage: " about medicine running out", refusal: " about people refusing", health: " about a side effect or illness", data: " about a phone or data problem", other: "" };
const callAbout = (d) => (Object.hasOwn(CALL_ABOUT, d?.kind ?? "") ? CALL_ABOUT[d.kind] : "");
const CODE = /^[\p{L}\p{N}%][\p{L}\p{M}\p{N}._%+-]{0,23}(?: [\p{L}\p{M}\p{N}._%+-]{1,23})?$/u, NAMES = new Set(["item", "unit", "channel"]), OURS = /^(core|gate|agents)$/, STEPS_OF_OURS = /^(action|agent|rule|rules|answer|engine|clock|limit|handler|follow_up)\.|^report\.(seen|taken)$/;
/** Everything a person may have written in an event, whatever its type, or null: the same as Core's freeText (contract 58), held together by a test. A type this page doesn't expect must never hide somebody's words. */
export function written(e) {
  if (OURS.test(e.source ?? "") || STEPS_OF_OURS.test(e.type)) return null;
  const out = [], look = (v, name) => {
    if (typeof v === "string") { if (v.trim() && !(NAMES.has(name) && CODE.test(v))) out.push(v.trim()); }
    else if (Array.isArray(v)) for (const x of v) look(x, name);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) look(x, k);
  };
  const { by, action_id, ...rest } = e.data ?? {}, { kind, ...said } = e.data ?? {}, ours = e.source === "capture" && said.channel === "call" && Object.hasOwn(CALL_ABOUT, kind ?? ""); // the word for the kind of a call is ours, not the caller's
  look(e.type === "reply.received" ? rest : ours ? said : e.data);
  return out.length ? out.join("\n") : null;
}
/** A count without a word from anybody. */
export const counts = (e) => COUNTS.has(e.type) && written(e) === null;

export const CHANNEL = { sms: "SMS", whatsapp: "WhatsApp", call: "phone call", email: "email", hcm: "HCM" };
export const MODES = {
  stopped: ["Stopped", "It writes down what arrives and does nothing else."],
  log_only: ["Only writes down", "It writes down what it would do, and does nothing."],
  ask_first: ["Asks first", "It asks a person before every action."],
  normal: ["Acts within the rules", "It acts by itself where the rules allow it, and asks for the rest."],
};
export const PARTS = { feeder: "New data", rules: "Rules", agents: "Agents", connectors: "Sending", approvals: "Requests" };
export const LEVELS = { act: "By itself", ask: "After a yes", alert: "Only suggests it", log: "Only writes it down", never: "Never" };
export const DECIDED = { action_list: "the list of actions", agent: "the agent's own limit", rule: "the rule", access: "the access rules", mode: "how far the engine may go", caller: "the part that proposed it", untrusted: "a message nobody has checked", limit: "a limit on how much goes out" };
export const RESULTS = { arrived: "It arrived", not_arrived: "It didn't arrive", unknown: "Nobody knows whether it arrived" };

const parts = (path) => String(path ?? "").split("/").filter(Boolean);
export const place = (path) => parts(path).at(-1) ?? "a place that isn't known";
export const longPlace = (path) => parts(path).slice(-2).reverse().join(", ") || "Place not known";
let viewer = null;
/** Who is looking at the page: to them it says "you", to everybody else their role and place. */
export const setViewer = (person) => { viewer = person ?? null; };
export const isYou = (w) => Boolean(viewer && w && w.role === viewer.role && (w.place ?? null) === (viewer.place ?? null));
/** The verb that fits: verb(w, "is", "are") */
export const verb = (w, one, you) => (isYou(w) ? you : one);
export const who = (w) => (isYou(w) ? "you" : w?.role_label ? (w.place && w.place !== "*" ? `the ${lower(w.role_label)} in ${place(w.place)}` : `the ${lower(w.role_label)}`) : "somebody whose role isn't known");
const some = (list, words) => list.slice(0, 2).map(words).join(", ") + (list.length > 2 ? ` and ${list.length - 2} more` : "");
/** One line about where data comes from: everywhere, or which areas have been silent and since when. `at` is the time in the replay. */
export function areaLine(list, at) {
  if (!list?.length) return "";
  const noun = list.every((x) => parts(x.place).length === 3) ? "ward" : "area", dark = list.filter((x) => x.value == null);
  const silent = list.filter((x) => x.value != null && !(Date.parse(at) - Date.parse(x.value) <= 3600000)).sort((a, b) => Date.parse(a.value) - Date.parse(b.value));
  // Everybody stopped at about the same time, as every evening: that is no alarm. Only who stopped clearly earlier stands out.
  if (list.length > 1 && silent.length === list.length) {
    const last = Math.max(...silent.map((x) => Date.parse(x.value))), behind = silent.filter((x) => last - Date.parse(x.value) > 3600000), end = new Date(last).toISOString();
    return [`No new records since ${day(end) === day(at) ? clock(end) : moment(end)}`, behind.length && `${behind.length === 1 ? "1 stopped" : `${behind.length} stopped`} earlier: ${some(behind, (x) => `${place(x.place)} (last on ${moment(x.value)})`)}`].filter(Boolean).join(". ");
  }
  if (!dark.length && !silent.length) return list.length === 1 ? `${place(list[0].place)} sent data in the last hour` : `All ${list.length} ${noun}s sent data in the last hour`;
  return [silent.length && `${silent.length} of ${list.length} ${noun}${list.length === 1 ? "" : "s"} sent nothing in the last hour: ${some(silent, (x) => `${place(x.place)} (last on ${moment(x.value)})`)}`,
    dark.length && `Not known when data last came from ${some(dark, (x) => place(x.place))}`].filter(Boolean).join(". ");
}
/** The same at the beginning of a sentence. */
export const Who = (w) => who(w).replace(/^./, (c) => c.toUpperCase());
/** "Judge" is only the engine's own name for whoever reads a message when no agent with a place does. */
const the = (name) => (name && name !== "Judge" ? name : "An agent");
/** Whoever proposed an action: a person by role and place, or an agent by name. */
const proposer = (d) => (d.proposed_by ? Who(d.proposed_by) : the(d.agent_name));
export const lower = (s) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const action = (d) => d.label || "An action";
/** What an action does, with its recipient, as one sentence part: "Send a message to Field supervisor in Belozu". */
export const deed = (id, label, to) => (!to ? label || "An action" : /^(message|report)\./.test(id) ? `Send a ${id.startsWith("report") ? "report" : "message"} to ${who(to)}` : id === "call.staff" ? `Call ${who(to)}` : id === "stock.request" ? `Ask ${who(to)} for stock` : label || "An action");
/** What doesn't happen until somebody answers: "Until you answer, …" */
export const missing = (id, to) => (!to || !/^(stock|message|report|call)\./.test(id) ? "it isn't done" : id === "stock.request" ? `${who(to)} ${verb(to, "isn't", "aren't")} asked` : id === "call.staff" ? `${who(to)} ${verb(to, "isn't", "aren't")} called` : `${who(to)} ${verb(to, "doesn't", "don't")} get the ${id.startsWith("report") ? "report" : "message"}`);
/** Things the engine only does in its own lists. */
const OWN = { "followup.set": "It will be looked at again later", "followup.close": "Nothing more to follow up", "task.create": "Put on the to-do list" };
const doing = (d) => lower(deed(d.action ?? "", action(d), d.to));
const stop = (s) => (s && !/[.!?…]$/.test(s) ? s + "." : s ?? "");

/** 1,284 or "Not known". Never 0 for something nobody told us. */
export function amount(v) {
  if (v?.under) return `Under ${v.under}`;
  if (v?.value == null) return "Not known";
  return typeof v.value === "number" ? v.value.toLocaleString("en-GB", { maximumFractionDigits: 1 }) : /^\d{4}-\d\d-\d\dT/.test(v.value) ? moment(v.value) : String(v.value);
}
export const known = (v) => v?.value != null || Boolean(v?.under);
export const measured = (v) => (known(v) && v.unit ? (["%", "percent"].includes(v.unit) ? `${amount(v)}%` : `${amount(v)} ${v.unit}`) : amount(v));

const JUDGED = { yes: "The rule applies.", no: "The rule doesn't apply.", unsure: "It couldn't tell what follows from it." };
const JUDGED_HEALTH = { yes: "It may be about somebody's health.", no: "It isn't about anybody's health.", unsure: "It couldn't tell whether it is about somebody's health." };
const FAILED = { off: "Agents are switched off.", slow: "The answer took too long.", rejected: "The answer didn't pass the checks.", budget: "The budget for today is used up." };
const labels = new Map();
/** Names of facts come from the server once; events carry only the fact itself. */
export const setLabels = (facts) => { for (const f of facts ?? []) labels.set(f.id, f.label); };
export const factLabel = (f) => f.label || labels.get(f.fact) || "A figure this page can't name";

/** Without a name the figure is the total of all medicines, never one of them. */
const stockOf = (d) => (d.item ? ` of ${d.item}` : ", all medicines together,");
/** The story whose open request already covers this report. */
/** A repeat shortly after the request was answered: nothing waits any more, but there is a request to look at. */
const answeredIn = (d) => (d?.joined?.waiting === false && typeof d.joined.chain === "string" ? { link: { chain: d.joined.chain, words: "See the request that was already answered" } } : {});
const joinedTo = (d) => (d?.joined?.waiting === true && typeof d.joined.chain === "string" ? d.joined.chain : null);
/** One step: { text, quote, why, facts, simulated, quiet }. quiet: only worth a line while nothing has followed yet. */
const STEPS = {
  "report.received": (d, e) => ({ text: d.channel === "call" ? `A phone call from ${place(e.place)}${callAbout(d)} was written down` : `A message came from ${place(e.place)}${CHANNEL[d.channel] ? " by " + CHANNEL[d.channel] : ""}`, quote: d.text }),
  "stock.reported_out": (d, e) => ({ text: `${place(e.place)} reported that ${d.item || "a medicine"} ran out`, quote: d.text }),
  "refusal.reported": (d, e) => ({ text: `${place(e.place)} reported ${d.count == null ? "refusals" : d.count === 1 ? "1 refusal" : `${d.count.toLocaleString("en-GB")} refusals`}`, quote: d.text }),
  "side_effect.reported": (d, e) => ({ text: `${place(e.place)} reported a possible side effect`, quote: d.text }),
  "stock.level": (d, e) => ({ text: `${place(e.place)}: ${measured(d)}${stockOf(d)} left` }),
  "stock.received": (d, e) => ({ text: `${place(e.place)} received ${measured(d)}${stockOf(d).replace(/,$/, "")}` }),
  "sync.up": (d, e) => ({ text: `Phones in ${place(e.place)} sent data` }),
  "sync.down": (d, e) => ({ text: `Phones in ${place(e.place)} fetched data` }),
  "login": (d, e) => ({ text: `Sign-ins in ${place(e.place)}` }),
  "delivery.recorded_batch": (d, e) => ({ text: `New treatment records from ${place(e.place)}` }),
  "visit.recorded_batch": (d, e) => ({ text: `New visit records from ${place(e.place)}` }),
  "clock.hour": () => ({ text: "The hourly check" }),
  "rule.matched": () => ({ text: "The engine is finding out who should look at it", quiet: true }),
  "rule.skipped": (d) => (joinedTo(d) ? { text: (d.reason ?? "").replace(/\s*Reported again, \d+ times?\.$/, "") || "A request for this place is already waiting.", link: { chain: joinedTo(d), words: "See the request and its story" } } : d.again ? { text: `Reported again, ${d.again === 1 ? "once" : `${d.again} times`}`, again: true, ...answeredIn(d) } : { text: "Not followed up", why: d.reason, skipped: true }),
  "agent.called": (d) => ({ text: `${the(d.agent_name)} is checking it`, quiet: true }),
  "agent.answered": (d) => (d.purpose === "judge" ? { text: `${the(d.agent_name)} read the message. ${(asksHealth({ data: d }) ? JUDGED_HEALTH : JUDGED)[d.answer] ?? "The answer isn't known."}`, why: d.why, quiet: d.answer === "yes" && !d.why } : { text: `${the(d.agent_name)}: ${stop(d.finding) || "checked it."}`, why: d.reason, facts: d.facts }),
  "agent.failed": (d) => (d.result === "no_pattern" ? { text: `${the(d.agent_name)} couldn't put its finding into words`, why: "A fixed message goes out instead." } : d.last === false ? { text: `${the(d.agent_name)} is trying a second time`, quiet: true } : { text: `${the(d.agent_name)} couldn't check it`, why: d.reason ?? FAILED[d.result] }),
  "proposal.made": (d, e) => ({ text: d.proposed_by ? `${Who(d.proposed_by)} proposed something by hand` : `Somebody proposed something by hand for ${place(e.place)}`, quote: d.text }),
  "action.proposed": (d) => ({ text: d.proposed_by ? `Proposed by hand: ${doing(d)}` : `${the(d.agent_name)} suggests: ${doing(d)}`, quiet: true }),
  "action.refused": (d) => ({ text: `Not done: ${doing(d)}`, why: d.reason, quote: d.text }),
  "action.logged_only": (d) => (d.own_answer ? { text: "Kept here only, because the person who would be told wrote it", quiet: true } : d.told_by ? { text: `Not sent: ${who(d.to)} already got a message about this report` } : d.held_as ? { text: `Not sent as a message of its own, because too many came at once. ${Who(d.to)} ${verb(d.to, "finds", "find")} the report under "Waiting for you".`, quote: d.text } : d.limit_event || d.decided_by === "limit" ? { text: `Held back, because too much went out in a short time: ${doing(d)}. It is listed in the next collected message.`, quote: d.text } : { text: `Only written down, not done: ${doing(d)}`, quote: d.text }),
  "action.alerted": (d) => ({ text: d.told ? `${Who(d.told)} ${verb(d.told, "is", "are")} told about it here. Nothing was sent.` : `${Who(d.to)} ${verb(d.to, "was", "were")} told`, quote: d.text }),
  "action.asked": (d) => ({ text: `${proposer(d)} ${verb(d.proposed_by, "asks", "ask")} ${who(d.waits_for)} for a yes: ${doing(d)}${d.repeat ? ", again" : ""}`, quote: d.text }),
  "action.approved": (d) => ({ text: `${Who(d.by)} said yes` }),
  "action.rejected": (d) => ({ text: `${Who(d.by)} said no. Nothing was sent.` }),
  "action.expired": (d) => ({ text: "Nobody answered in time, so nothing was done", why: d.reason }),
  "action.escalated": (d) => ({ text: `No answer yet. Now ${who(d.waits_for)} ${verb(d.waits_for, "is", "are")} asked.` }),
  "action.started": (d) => ({ text: `In progress: ${doing(d)}`, quiet: true }),
  "action.done": (d) => ({ text: OWN[d.action] ?? (d.to && isPreview(d) && CHANNEL[d.connector] ? `${d.connector === "call" ? "Phone call" : `${CHANNEL[d.connector]} message`} to ${who(d.to)}` : d.to && CHANNEL[d.connector] ? `${Who(d.to)} got ${d.connector === "call" ? "a phone call" : `a message by ${CHANNEL[d.connector]}`}` : `Done: ${doing(d)}`), quote: d.text }),
  "action.failed": (d) => ({ text: `Didn't work: ${doing(d)}`, why: d.reason }),
  "action.unsure": (d) => ({ text: `Not sure whether this arrived: ${doing(d)}`, why: d.reason }),
  "action.settled": (d) => ({ text: `${RESULTS[d.result] ?? "Settled"}, ${verb(d.by, "says", "as")} ${who(d.by)}${verb(d.by, "", " say")}` }),
  "call.sorted": (d) => ({ text: `Sorted as: ${lower(CALL_KIND[d.kind] ?? CALL_KIND.other)}` }),
  "call.collected": (d) => ({ text: Array.isArray(d.reports) && d.reports.length ? `${d.reports.length === 1 ? "1 report" : `${d.reports.length} reports`} by phone put together for one call` : "Reports by phone put together for one call" }),
  "call.ringing": (d) => ({ text: `The call page rang for ${who(d.to)}`, quote: d.text }),
  "call.busy": (d) => ({ text: `${Who(d.to)} ${verb(d.to, "is", "are")} in another call. It keeps ringing.`, quiet: true }),
  "call.picked_up": (d) => ({ text: `${Who(d.to)} picked up`, quiet: true }),
  "call.answered": (d) => ({ text: `${Who(d.to)} ${{ understood: "heard the report and understood it", yes: "said yes in the call", no: "said no in the call" }[d.answer] ?? "answered the call"}${{ voice: ", by voice", button: ", with a button" }[d.by] ?? ""}` }),
  "call.not_answered": (d) => ({ text: `${Who(d.to)} picked up but gave no answer`, why: { ended: "The call was ended before an answer.", time: "No answer came in time." }[d.reason] }),
  "call.missed": (d) => ({ text: `${Who(d.to)} didn't pick up`, why: { time: "It rang for 30 seconds.", not_signed_in: `${Who(d.to)} didn't have the call page open.`, declined: `${Who(d.to)} pressed "Not now".` }[d.reason] }),
  "call.refused": (d, e) => ({ text: `A report by phone from ${place(e.place)} was refused`, why: "It named a place outside the caller's area." }),
  "warehouse.wanted": (d) => ({ text: `${Who(d.wanted_by)} ${verb(d.wanted_by, "wants", "want")} the warehouse asked${d.repeat ? " again" : ""}${{ voice: ", by voice", button: ", with a button" }[d.via] ?? ""}` }),
  "answer.refused": (d) => ({ text: "An answer was not accepted", why: d.reason }),
  "reply.received": (d) => ({ text: `${Who(d.by)} answered`, quote: d.text }),
  "report.seen": (d) => ({ text: `${Who(d.by)} ${verb(d.by, "has", "have")} ${d.read_only === true ? "read the answer" : "seen this report"}` }),
  "report.taken": (d) => ({ text: `${Who(d.by)} ${verb(d.by, "is", "are")} looking after this` }),
  "follow_up.due": (d) => ({ text: "Time to ask again", why: d.reason }),
  "follow_up.closed": (d) => ({ text: "Closed", why: d.reason }),
  "handler.parked": (d) => ({ text: "One part of the engine failed on this again and again. A person has to look at it.", why: d.reason }),
  "handler.resumed": () => ({ text: "The part that had failed works again" }),
  "limit.reached": (d) => ({ text: "The engine held back, because a limit was reached", why: d.reason }),
};
/** Only an explicit `false` counts. A missing field means that nobody said anything about it, so the page doesn't either. */
export const UNCONFIRMED = "Not confirmed by the caller";
const unconfirmed = (e) => e.data?.confirmed === false && !/^(action|rule|agent)\./.test(e.type);
export function step(e) {
  if (e.foreign) return { text: "A step outside your area", foreign: true };
  const words = written(e), known = STEPS[e.type]?.(e.data ?? {}, e), s = known ?? { text: words ? `Something was written in ${place(e.place)}` : "Something was recorded that this page can't explain yet" };
  return { ...s, ...(!s.quote && words && { quote: words }), ...(unconfirmed(e) && { note: UNCONFIRMED }), simulated: Boolean(e.stand_in), unchecked: Boolean(e.based_on_untrusted || e.trust === "untrusted") };
}

/** How the story came in, if a person wrote its first event: "A message that came in by SMS". null: nobody wrote it. */
export function cameIn(events) {
  const e = events.find((x) => x.id === x.chain) ?? events[0], by = CHANNEL[e?.data?.channel];
  if (e?.type === "proposal.made") return "A proposal by a person, without the AI";
  if (!e || written(e) === null) return null;
  return e.data.channel === "call" ? "A phone call that was written down" : by ? `A message that came in by ${by}` : "Something a person wrote";
}
const forRequest = (e, events) => e.data?.for_request ?? events.find((x) => x.type === "action.proposed" && x.data?.action_id === e.data?.action_id)?.data.for_request;
/** Only the inner workings: nothing was found, asked, held back or gone wrong here, and it isn't a health message. */
export function minor(s, events) {
  const e = s.event, d = e.data ?? {};
  if (s.open || s.note || s.foreign || d.health === true || d.proposed_by) return false; // what a person asked for is never fine print
  return e.type === "action.logged_only" ? Boolean(d.told_by || d.own_answer) : e.type === "action.done" && (d.action === "followup.set" || Boolean(forRequest(e, events)));
}
/** Nobody says yes to what their own message started; the gate refuses it. So no page may ask them to. */
export function startedBy(w, events) {
  const first = events.find((e) => e.id === e.chain) ?? events[0];
  return Boolean(w && first?.actor?.kind === "person" && first.actor.role === w.role);
}
/** A slow call gets a second one beside it. The one that wasn't needed any more ends as a failure, but nothing failed. */
const spare = (e) => e.type === "agent.failed" && e.data?.result === "not_needed";
const LOOKING = { stock: "Looking at the stock", data: "Looking at the records", coverage: "Looking at the coverage", safety: "Looking at the report", coordinator: "Putting the findings together" };
const CALL_MS = 90000, GAP_MS = 15000;
/** What is going on in a story at this moment, or null. `now` is the engine's real time. A call without an end (the engine was killed) and a report nobody takes up stop counting after a while: the page never claims work that nobody does. */
export function busy(events, { now = Date.now(), stopped = false } = {}) {
  if (stopped || !events.length) return null;
  const age = (e) => now - Date.parse(e.recorded_at ?? NaN), same = (a, b) => ["purpose", "rule", "agent"].every((k) => (a.data?.[k] ?? null) === (b.data?.[k] ?? null));
  const ended = (c, i) => events.some((e, j) => (e.type === "agent.answered" || e.type === "agent.failed") && ((c.data?.call && e.data?.call === c.data.call) || (j > i && !spare(e) && e.data?.last !== false && same(e, c))));
  const open = events.filter((e, i) => e.type === "agent.called" && age(e) < CALL_MS && !ended(e, i)), handle = open.findLast((e) => e.data?.purpose !== "judge");
  if (handle) return LOOKING[handle.data?.kind] ?? "Looking at it";
  if (open.length) return "An agent is reading the message";
  // Between two steps, and in the first moments: a person's words are there and nothing has come of them yet.
  const first = events.find((e) => e.id === e.chain) ?? events[0], last = events.filter((e) => !spare(e)).at(-1);
  const between = last === first || last.type === "rule.matched" || (last.type === "agent.answered" && last.data?.purpose === "judge");
  return written(first) !== null && between && !events.some((e) => /^(action|rule\.skipped|report\.seen)/.test(e.type)) && age(last) < GAP_MS ? "An agent is reading the message" : null;
}
const SHORTAGE_RULES = new Set(["stock-out-reported", "message-about-shortage"]);
/** Is this story about a shortage somebody reported? "yes", "reading" while an agent still finds out, or null. A side effect or a silent place never is. */
export function shortage(events, now) {
  const first = events.find((e) => e.id === e.chain && !e.foreign), said = (e) => e.type === "agent.answered" && e.data?.purpose === "judge" && SHORTAGE_RULES.has(e.data.rule);
  if (first?.type === "stock.reported_out") return "yes";
  if (first?.type !== "report.received") return null;
  if (events.some((e) => (said(e) && e.data.answer === "yes") || (e.type === "agent.called" && e.data?.purpose === "handle" && e.data.kind === "stock"))) return "yes";
  return !events.some(said) && busy(events, now) ? "reading" : null;
}
/** Where a report leads that came while a request was waiting: there the stock was checked, and its words stand there too. */
export const joins = (events) => { const e = events.findLast((x) => x.type === "rule.skipped" && joinedTo(x.data)); return e && !events.some((x) => x.id === joinedTo(e.data)) ? joinedTo(e.data) : null; };
/** What became of every request somebody answered: { id, by, at, yes, end, name, text, reason }. end: "no", "stopped" (it never went out), "failed", "unsure", "sent" or "going". A yes alone never means that it arrived. */
const AFTER_YES = { stopped: "but it was stopped and not sent", failed: "but it wasn't sent", not_arrived: "but it didn't arrive", unsure: "but nobody knows whether it was sent" };
export function outcomes(events) {
  const list = [];
  for (const id of new Set(events.map((e) => e.type?.startsWith("action.") && e.data?.action_id).filter(Boolean))) {
    const own = events.filter((e) => e.data?.action_id === id), yes = own.find((e) => e.type === "action.approved"), over = own.findLast((e) => /^action\.(refused|rejected|logged_only|alerted|expired|failed|unsure|settled|done)$/.test(e.type));
    const answer = yes ?? own.find((e) => e.type === "action.rejected" || (e.type === "action.refused" && e.data.yes === true && e.data.by)); if (!answer?.data.by) continue;
    const kind = over?.type.slice(7), end = answer.type === "action.rejected" ? "no" : ["refused", "logged_only", "alerted", "expired", "rejected"].includes(kind) ? "stopped" : kind === "settled" ? { arrived: "sent", not_arrived: "not_arrived" }[over.data.result] ?? "unsure" : kind === "done" ? "sent" : kind ?? "going";
    if (["stopped", "failed", "not_arrived"].includes(end) && events.some((e) => e.type === "action.done" && e.data?.again_of === id)) continue; // asked again, and that one went out
    list.push({ id, by: answer.data.by, at: answer.at, yes: end !== "no", end, name: deed(answer.data.action ?? "", answer.data.label, answer.data.to), text: [`${Who(answer.data.by)} said ${end === "no" ? "no" : "yes"}`, AFTER_YES[end]].filter(Boolean).join(", "), reason: over?.data.reason ?? "" });
  }
  return list.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
/** Said yes, and yet nothing went out or arrived. These stay in the head of the story, whatever else happens. */
export const inVain = (events) => outcomes(events).filter((o) => ["stopped", "failed", "not_arrived"].includes(o.end));
/** What the head says once no request in the story is open any more: the last answer, and before it every yes that isn't known to have gone out. */
export function decided(events) {
  const open = (e) => ["action.asked", "action.escalated"].includes(e.type) && !events.some((x) => x.data?.action_id === e.data.action_id && /^action\.(approved|rejected|expired|refused)$/.test(x.type ?? ""));
  const all = events.some(open) ? [] : outcomes(events);
  return all.filter((o, i) => i === all.length - 1 || AFTER_YES[o.end]);
}
/** Marks on a message whose sign wasn't clear, or that nobody has checked for one. */
/** What the message is about, never more than is known: `urgent` stands on the proposal and says whether the sign was clear. */
const aboutWhat = (e, events) => { const urgent = events.find((x) => x.type === "action.proposed" && x.data?.action_id === e.data.action_id)?.data?.urgent; return e.data.health !== true ? "about " + place(e.place) : `${UNSURE.has(urgent) ? "that may be " : ""}about somebody's health`; };
/** Messages to this person that nobody has answered yet: { id, health, name }. */
export const unanswered = (events) => events.filter((e) => e.type === "action.done" && isYou(e.data?.to) && !e.data.collected && !(e.data.health !== true && events.some((x) => byPhone(x) && x.data.action_id === e.data.action_id)) && !events.some((x) => byAsked(x) && (x.data.action_id === e.data.action_id || x.cause === e.id)))
  .map((e) => ({ id: e.data.action_id, health: e.data.health === true, name: `Reply to the message ${aboutWhat(e, events)}` }));
/** When somebody last said yes or no in this story, as the engine's real time, or null. */
export const answeredAt = (events) => events.findLast((e) => ["action.approved", "action.rejected"].includes(e.type) || (e.type === "action.refused" && typeof e.data?.yes === "boolean"))?.recorded_at ?? null;
/** The call page rang for this action. Its "done" then only means that it rings; what became of the call stands in the steps after it. */
const rang = (e, events) => e.type === "action.done" && e.data?.action === "call.staff" && events.some((x) => x.type === "call.ringing" && x.data?.action_id === e.data.action_id);
/** What a report by phone is about: as the agents understood it (`call.sorted`, the last one counts), otherwise as it was written down. */
export const kindOf = (e, events) => events.findLast((x) => x.type === "call.sorted" && x.data?.report === e.id)?.data.kind ?? e.data?.kind;
/** The last thing that happened in each call, without what only prolongs the ringing. */
const lastOfCalls = (events) => [...events.reduce((m, e) => (/^call\.(ringing|picked_up|answered|not_answered|missed)$/.test(e.type ?? "") ? m.set(e.data?.action_id, e) : m), new Map()).values()];
/** The steps worth reading: quiet ones only at the end, skipped rules only if nothing took the story up. */
export function steps(events) {
  const taken = events.some((e) => e.type === "rule.matched");
  const titles = new Set(events.filter((e) => e.type === "rule.matched").map((e) => e.data?.title)); // a reason that only repeats the rule says nothing new
  // In the story with the open request the new report stands with its own words; "a request is already waiting" would say it twice.
  const here = (e) => e.type === "rule.skipped" && joinedTo(e.data) && events.some((x) => x.id === joinedTo(e.data)), told = (e) => here(e) && events.some((x) => x.id === e.data.report || (x.id === x.chain && x.id !== joinedTo(e.data) && [e.cause, ...(e.causes ?? [])].includes(x.id)));
  const all = events.filter((e) => !spare(e) && !told(e) && !(rang(e, events) && !e.data.also?.length)).map((e) => (here(e) ? { ...e, data: { ...e.data, joined: null, again: e.data.again || 1 } } : e)).map((e) => ({ event: e, ...step(e), ...(["action.asked", "action.escalated"].includes(e.type) && startedBy(e.data?.waits_for, events) && { text: `${the(e.data.agent_name)} asks for a yes: ${doing(e.data)}`, why: `It began with ${isYou(e.data.waits_for) ? "your own message" : `a message from ${who(e.data.waits_for)}`}, so somebody else has to answer.` }), ...(rang(e, events) && { text: `It rang for ${who(e.data.to)}`, quote: null }) })).map((s) => (titles.has(s.why) ? { ...s, why: null } : s)).filter((s) => !(s.skipped && taken));
  const again = all.findLast((s) => s.again);
  return all.filter((s, i) => (!s.quiet || i === all.length - 1) && (!s.again || s === again));
}

const S = (kind, word) => ({ kind, word });
/** A report marked as seen. With `read_only`, set by the server, one person has only read an answer; that settles nothing (CONTRACT.md, 57). */
/** An answer by the person who was asked. The server sets `asked` from the sign-in; the gate goes by the same field (CONTRACT.md, 57). Somebody else's answer settles nothing. */
/** Where a story stands, worked out from its events. The most pressing state of its actions wins. */
export function standing(events) {
  const last = new Map(), has = (t) => events.some((e) => e.type === t), answered = events.some(byAsked);
  for (const e of events) {
    if (e.type?.startsWith("action.") && e.data?.action_id) last.set(e.data.action_id, e);
  }
  const now = [...last.values()].map((e) => e.type.slice(7)), any = (...names) => names.some((n) => now.includes(n));
  if (any("asked", "escalated")) return S("wait", "Waiting for an answer");
  if (any("unsure")) return S("warn", "Not sure it arrived");
  const calls = lastOfCalls(events), called = calls.at(-1), talked = calls.some(byPhone);
  if (calls.some((e) => e.type === "call.ringing")) return S("wait", "Ringing");
  if (calls.some((e) => e.type === "call.picked_up")) return S("wait", "In a call");
  if (any("approved", "started", "proposed")) return S("plain", "In progress");
  const end = events.findLast((e) => /^follow_up\./.test(e.type));
  if (end?.type === "follow_up.closed") return S("good", "Solved");
  if (any("failed")) return S("bad", "Didn't work");
  if (any("expired")) return S("warn", "Nobody answered");
  if (end) return S("wait", "Ask again");
  if (inVain(events).some((o) => o.end === "stopped")) return S("warn", "Not done"); // nobody can reply to what never went out
  if ([...last.values()].some((e) => e.type === "action.done" && e.data.action === "followup.set") && !answered && !talked) return S("plain", "Waiting for a reply");
  if (answered) return S("good", "Answered");
  if ([...last.values()].some((e) => e.type === "action.settled" && e.data.result !== "arrived")) return S("warn", "Not confirmed");
  // A message that went out solves nothing; "Solved" stands only where a person or the records said so.
  const done = [...last.values()].filter((e) => e.type === "action.done" && !rang(e, events)).map((e) => e.data);
  if (done.some((d) => d.action === "stock.request")) return S("plain", "Warehouse asked");
  if (called?.type === "call.answered") return called.data.answer === "no" ? S("plain", "Answered with no") : S("good", "Answered");
  if (called?.type === "call.not_answered") return S("warn", "Heard, no answer");
  if (done.some((d) => d.to) && done.filter((d) => d.to).every((d) => isPreview(d) && !d.also?.some((a) => a.result === "done"))) return S("plain", "Message shown here");
  if (done.some((d) => d.connector === "call" && !isPreview(d))) return S("plain", "Phone call made");
  if (done.some((d) => d.to)) return S("plain", "Message sent");
  if (called?.type === "call.missed") return S("warn", "Not picked up");
  if (has("call.refused")) return S("plain", "Refused");
  if (any("done")) return S("plain", "On the to-do list");
  if (any("settled")) return S("good", "It arrived");
  if (events.some(isSeen)) return S("good", "Seen");
  if ([...last.values()].some((e) => e.type === "action.alerted" && e.data.told)) return S("warn", "To be read");
  if (any("alerted")) return S("good", "Passed on");
  if (any("rejected")) return S("plain", "Answered with no");
  if (any("refused")) return S("warn", "Not done");
  if ([...last.values()].some((e) => e.type === "action.logged_only" && (e.data.limit_event || e.data.decided_by === "limit"))) return S("warn", "Held back");
  if (any("logged_only")) return S("plain", "Only written down");
  if (joins(events)) return S("plain", "Joined an open request");
  if (events.some((e) => e.type === "agent.failed" && e.data?.last !== false)) return S("warn", "Couldn't be checked");
  if (has("agent.answered")) return S("plain", "Checked");
  if (has("rule.matched") || has("agent.called")) return S("plain", "Being checked");
  if (events.some(isSeen)) return S("good", "Seen");
  if (has("rule.skipped")) return S("plain", "Not followed up");
  return events.some((e) => e.trust === "untrusted") ? S("warn", "Not looked at yet") : S("plain", "Received");
}

/** Reports that joined another story; they would stand in the list twice. */
export const joined = (stories) => new Set([...stories.values()].flat().filter((e) => e.data?.again && e.data.report && e.chain !== e.data.report).map((e) => e.data.report));

/** The state of a story for this person: an answer they haven't marked as seen isn't settled, and neither is an open health question. */
export const stateFor = (s, unread) => (unread ? S("warn", "Answer to read") : s.state.word === "Answered" && s.healthOpen ? S("warn", "Still open") : s.state);
const roleNames = new Map();
export const setRoles = (roles) => { for (const r of roles ?? []) roleNames.set(r.id, r.label); };
/** Who is responsible for a place: the district it lies in, or the state above it. */
export function responsible(path) {
  const p = parts(path), role = p.length >= 2 ? "district" : p.length ? "state" : "national", role_label = roleNames.get(role);
  return role_label ? { role, role_label, place: p.slice(0, 2).join("/") || null } : null;
}

/** A check by the clock says nothing by itself: the story is about what it found, and where. */
function found(events) {
  const hits = events.filter((e) => e.type === "rule.matched" && !e.foreign), places = [...new Set(hits.map((e) => e.place).filter(Boolean))];
  if (!hits.length) return null;
  const names = places.map(place), where = names.length > 3 ? `${names.length} places` : names.join(", ").replace(/, ([^,]*)$/, " and $1");
  return { place: places.length === 1 ? places[0] : null, text: hits.every((e) => e.data?.rule === "silent-place") && where ? `No records from ${where}` : [hits[0].data?.title ?? "The hourly check found something", where].filter(Boolean).join(": ") };
}

export function story(chain, events) {
  const seen = events.filter((e) => !e.foreign), first = events.find((e) => e.id === chain && !e.foreign) ?? seen[0], list = steps(events), last = list.at(-1), times = seen.map((e) => e.at).filter(Boolean);
  const state = standing(events), open = events.findLast((e) => ["action.asked", "action.escalated"].includes(e.type) && !events.some((x) => x.data?.action_id === e.data.action_id && /^action\.(approved|rejected|expired|refused)$/.test(x.type)));
  const waits = state.word === "Waiting for an answer" && open ? `${deed(open.data.action ?? "", open.data.label, open.data.to)}? ${startedBy(open.data.waits_for, events) ? "Somebody else has to answer." : `${Who(open.data.waits_for)} ${verb(open.data.waits_for, "has", "have")} to answer.`}` : "";
  const hit = first?.type === "clock.hour" ? found(events) : null;
  const start = hit ?? (first ? step(first.type === "report.received" && kindOf(first, seen) !== first.data?.kind ? { ...first, data: { ...first.data, kind: kindOf(first, seen) } } : first) : { text: "Something outside your area" });
  return { chain, unconfirmed: events.some((e) => !e.foreign && unconfirmed(e)), title: start.text, quote: start.quote, place: first?.place ?? hit?.place, from: times[0], to: times.at(-1), again: joins(events) ? 0 : seen.findLast((e) => e.data?.again)?.data.again ?? 0,
    state, health: aboutHealth(events), healthOpen: healthOpen(events), care: careOf(events), mine: events.some((e) => e.type === "action.done" && e.data?.health === true && isYou(e.data.to)) || isYou(responsible(first?.place)), told: events.findLast((e) => e.type === "action.done" && e.data?.to && e.data.health === true)?.data.to ?? null, latest: waits ? waits : (first?.type === "report.received" || healthOpen(events)) && start.quote ? `“${start.quote}”` : list.length > 1 ? last.text : start.quote ? `“${start.quote}”` : "", size: events.length, duty: state.word === "Not looked at yet" ? responsible(first?.place) : null };
}
/** For roles without the live engine: where their own pages are. An administrator manages access and sees no reports either. */
export const notForYou = (person) => `As ${person.role_label} you have no access to the live engine. ` + (person.role === "admin" ? "You manage who may see what; this account shows no figures." : "The finished reports are made for you.");
