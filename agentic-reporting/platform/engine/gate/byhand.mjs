// A person proposes an action by hand, without the model. From here on it is the path of every other proposal: decide(), the limits, record(), the yes, the log.
// What is different: the person's own rights count, nobody says yes to their own proposal, and the typed text gets the health question like every text a person writes.
import { sha256 } from "./yaml.mjs";
import { masked } from "../core/event.mjs";
import { asksAbove, decide, outOfReach } from "./levels.mjs";
import { REASONS, reached } from "./limits.mjs";
import { NOBODY, contents, onlyByEmail, performerData, record } from "./propose.mjs";
import { isAgent, personId } from "./rights.mjs";
import { EVERYWHERE, inside } from "./places.mjs";

const TYPE = "proposal.made", SOURCE = "by-hand", PER_MINUTE = 60;
const FIELDS = new Set(["action", "to", "place", "text", "hours", "chain", "key"]);
/** Not by hand, and why. The engine has no report of its own to make or send: that is what the reports app is for. */
const ELSEWHERE = new Set(["report.make", "report.send"]);
const EMAIL_ONLY = "This person can only be reached by email, and a typed text isn't sent by email. Nothing was sent.";

/** An error for the page: code and a plain sentence. Nothing was stored. */
const no = (code, text) => { throw Object.assign(new Error(text), { code, plain: true }); };

/** Whoever proposes, as decide() and record() need them. The boss is the next one up; at the top there is none. */
function performerOf(ctx, who) {
  const p = ctx.rights.person(who); if (isAgent(who) || !ctx.rights.ours(who) || !p.ok) return null;
  const place = p.places === "all" ? EVERYWHERE : Object.values(p.places[0]).join("/"), known = ctx.directory.label(p.role), role_label = known === p.role ? p.label : known;
  if (!ctx.rights.may(who, "view", place).ok) return null;
  return { ...asPerson(ctx, { role: p.role, role_label, place }, personId(who)), claims: who.claims ?? who };
}
/** `id`: a person's own id never stands in the data that pages get, only a mark that is the same for the same person. */
const asPerson = (ctx, by, id) => { const up = ctx.directory.up(by); return { kind: "person", id: `person_${sha256(id).slice(0, 16)}`, ...by, proposed_by: by, reports_to: up && { role: up.role, place: up.place } }; };
/** The same person later, from the log: at the yes the policy is asked again for this role and place. */
export const proposerOf = (ctx, a) => (a.proposed.data.proposed_by ? asPerson(ctx, a.proposed.data.proposed_by, a.proposed.actor.id) : null);

/** Why this can't be proposed by hand, whatever the levels say, or null. It is refused and logged like any other refusal. */
function closed(ctx, me, def, place, to) {
  if (ELSEWHERE.has(def.id)) return "Reports are made and sent in the reports app.";
  if (def.id === "followup.set" && !ctx.directory.find(me.role, me.place)) return "The engine has no way to reach you later, so it can't remind you.";
  if (to && !inside(to.place, place) && !inside(place, to.place)) return "This person isn't responsible for that place.";
  return to && onlyByEmail(ctx, def, to) ? EMAIL_ONLY : null;
}
const isMe = (me, to) => to.role === me.role && to.place === me.place;

/** What this person can choose, whatever the mode is: { actions: [{ id, label, text, hours?, places: [{ place, to: [{ role, role_label, place }] }] }] }.
 *  Worked out from the list of actions, the directory and the policy. `chain`: the story it is about; only there can something be closed. */
export function canPropose(ctx, who, { chain } = {}) {
  const me = performerOf(ctx, who); if (!me) return { actions: [] };
  const mine = ctx.directory.allPlaces().filter((p) => ctx.rights.covers(who, p)), root = storyFor(ctx, who, chain), open = root ? toClose(ctx, who, root) : [], out = [];
  for (const { id } of ctx.actions.list()) {
    const def = ctx.actions.get(id);
    if (def.max_level === "never" || (def.max_level === "ask" && !me.reports_to) || closed(ctx, me, def) || !ctx.rights.may(me.claims, def.policy_action, me.place).ok) continue;
    const at = id === "followup.close" ? mine.filter((p) => open.some((f) => f.place === p)) : mine;
    const places = at.map((place) => ({ place, to: def.reaches ? recipients(ctx, def, me, place) : [] })).filter((x) => !def.reaches || x.to.length), { text, hours } = def.input.properties;
    if (places.length) out.push({ id, label: def.label, text: { required: def.input.required.includes("text"), max: text.maxLength }, ...(hours && { hours: { min: hours.minimum, max: hours.maximum, default: def.defaults.hours } }), places });
  }
  return { actions: out };
}
/** Those responsible for the place, around it or inside it, whom this person may reach. */
function recipients(ctx, def, me, place) {
  const found = new Map();
  for (const role of def.recipients) for (const p of ctx.directory.allPlaces()) if (inside(place, p)) { const to = ctx.directory.find(role, p); if (to) found.set(to.id, to); }
  return [...found.values()].filter((to) => !isMe(me, to) && !outOfReach(def, me, to) && !closed(ctx, me, def, place, to) && (me.reports_to || !asksAbove(def, me, to))).map(({ role, role_label, place: at }) => ({ role, role_label, place: at }));
}
/** An event of the story that this person may see, in the present replay, or null. */
function storyFor(ctx, who, chain) {
  return (typeof chain === "string" && ctx.core.read({ chain, run: ctx.core.now().run, limit: 5000 }).find((e) => e.chain === chain && ctx.rights.covers(who, e.place))) || null;
}
/** What is open in a story. Nothing at all if part of it lies outside this person's area: it would be closed as well. */
function toClose(ctx, who, root) { const all = root.chains.flatMap((c) => ctx.ledger.openFollowUps(c)); return all.every((f) => ctx.rights.covers(who, f.place)) ? all : []; }

/** One line, and without numbers and addresses, exactly as the log will hold it. */
const typed = (text) => masked(text.replace(/\s+/g, " ").trim());

/** Reads the request and decides, without writing anything. Both the check and the real thing go through here. Mistakes in the form are errors; what the levels refuse is a decision. */
function look(ctx, who, body, campaign) {
  if (!body || typeof body !== "object" || Array.isArray(body)) no("form", "A proposal is an object.");
  const strange = Object.keys(body).find((k) => !FIELDS.has(k)); if (strange) no("form", `This isn't a field of a proposal: "${strange.slice(0, 40)}".`);
  const me = performerOf(ctx, who); if (!me) no("role", "Your role can't propose anything here.");
  const { action, to, place, text, hours, chain } = body, def = ctx.actions.get(action); if (!def) no("form", "There is no such action.");
  if (typeof text !== "string" || !text.trim()) no("form", "Please write a text.");
  if (typeof place !== "string" || !ctx.directory.allPlaces().includes(place) || !ctx.rights.covers(who, place)) no("place", "That isn't a place in your area.");
  const input = { ...def.defaults, ...(hours !== undefined && { hours }), ...(to !== undefined && { to }), place, text: typed(text) }, wrong = def.problems(input);
  if (wrong.length) no("form", `The proposal doesn't have the right form: ${wrong.slice(0, 3).join("; ")}.`);
  const root = storyFor(ctx, who, chain); if (!root && chain !== undefined && chain !== null) no("story", "There is no such story in your area.");
  if (action === "followup.close" && !(root && toClose(ctx, who, root).some((f) => f.place === place))) no("story", "This story has nothing open at this place that you could close.");
  const person = def.reaches ? ctx.directory.find(to.role, to.place) : null; campaign = root?.campaign ?? campaign ?? null;
  if (person && isMe(me, person)) no("form", "This message would go to you.");
  const d = decide(ctx, { byHand: true, closed: closed(ctx, me, def, place, person), action, input, to: person, performer: me, place, campaign, untrusted: true, facts: [], ownText: true });
  return { me, def, input, person, root, campaign, d };
}
const sending = (ctx, connector) => (connector && connector !== "none" ? { sending: ctx.connectorKind(connector) } : {});
/** The reason in a sentence for whoever proposed it. What the log says stands in the event. */
const REASON = { stopped: "The engine is stopped, so nothing can go out.", log: "The engine only writes down what it would do. Nothing is sent.", ask: "Somebody above you has to say yes first.", act: "You may do this yourself." };
const said = ({ level, decided_by, why }) => (level === "never" && decided_by === "mode" ? REASON.stopped : REASON[level] ?? why);

/** What would happen now: { level, waits_for?, reason, sending? }. Writes nothing. */
export function checkByHand(ctx, who, body, { campaign } = {}) {
  const { key: _, ...rest } = body ?? {}, { me, def, person, root, d, input } = look(ctx, who, rest, campaign);
  if (["ask", "act"].includes(d.level)) {
    const hit = reached(ctx, { performer: me, place: input.place, chains: root?.chains ?? [], to: d.level === "act" ? person : null });
    if (hit) return { level: "never", reason: limitText(hit) };
  }
  const boss = d.level === "ask" && bossOf(ctx, me); if (boss === null) return { level: "never", reason: NOBODY };
  return { level: d.level, ...(boss && { waits_for: boss }), reason: said(d), ...(["ask", "act"].includes(d.level) && sending(ctx, def.connector === "recipient" ? person.channel : def.connector)) };
}
const bossOf = (ctx, me) => { const b = me.reports_to && ctx.directory.find(me.reports_to.role, me.reports_to.place); return b ? { role: b.role, role_label: b.role_label, place: b.place } : null; };
export const limitText = (hit) => `${hit.limit === "performer" ? hit.reason.replace("The agent", "You") : hit.reason ?? REASONS[hit.limit]} So this doesn't go out. Please try again later.`;

/** Stores the proposal and what becomes of it in one step. The same key again changes nothing and says how it stands: { action_id, chain, state, waits_for?, expires_at?, reason, sending? }. */
export function proposeByHand(ctx, who, body, { campaign, extra } = {}) {
  const key = body?.key; if (typeof key !== "string" || !key.trim() || key.length > 200) no("form", '"key" is missing.');
  const id = personId(who), at = `${id}:${key}`, whole = ctx.core.trustworthy();
  return ctx.tx(() => {
    if (!performerOf(ctx, who)) no("role", "Your role can't propose anything here.");
    const mine = ctx.core.read({ type: TYPE, run: ctx.core.now().run, latest: true, limit: 5000 }).filter((e) => e.source === SOURCE && e.actor.id === id), had = mine.find((e) => e.key === at);
    if (had) return again(ctx, had, body);
    if (!whole.ok) no("stopped", whole.reason);
    const { me, def, input, person, root, campaign: of, d } = look(ctx, who, body, campaign);
    if (mine.filter((e) => ctx.realNow() - Date.parse(e.recorded_at) < 60_000).length >= PER_MINUTE) no("too_many", `At most ${PER_MINUTE} proposals a minute. Please wait a moment.`);
    const actor = { kind: "person", id, role: me.role };
    const made = ctx.emit(TYPE, { source: SOURCE, stand_in: true, trust: "untrusted", actor, key: at, place: input.place, campaign: of, ...(root && { causes: [root.id] }), data: { text: input.text, proposed_by: me.proposed_by } });
    const act = idOf(made), data = contents(ctx, { id: act, action: def.id, def, to: person, input: { ...input, text: made.data.text }, place: input.place, performer: me });
    record(ctx, { id: act, def, d, data, performer: me, rule: null, causes: [made.id], actor, extra: { ...extra, list: "by_hand" } });
    return standing(ctx, ctx.ledger.action(act));
  });
}
const idOf = (made) => `act_${sha256(made.id).slice(0, 24)}`;
function again(ctx, had, body) {
  const a = ctx.ledger.action(idOf(had)), p = a.proposed.data, hours = p.fields.find((f) => f.key === "hours")?.value, to = body.to && ctx.directory.find(body.to.role, body.to.place);
  const same = typeof body.text === "string" && had.data.text === typed(body.text) && p.action === body.action && p.place === body.place && (body.hours ?? hours) === hours && (to?.id ?? null) === (p.to?.id ?? null) && (body.chain ?? had.chain) === had.chain;
  return same ? standing(ctx, a) : no("key", "Something else was already proposed under this key.");
}
/** How a proposal stands now. `started`: on its way, and not yet known whether it arrived. `done`: it is out, or on our own list. */
const STATE = { logged: "logged", alerted: "logged", approved: "started" };
function standing(ctx, a) {
  const state = STATE[a.state] ?? a.state, { level, decided_by, reason, waits_for, expires_at } = (a.end ?? a.last ?? a.started).data, waits = state === "waiting";
  return { action_id: a.id, chain: a.proposed.chain, state, ...(waits && { waits_for, expires_at }), reason: a.approved || ["failed", "unsure", "rejected", "expired"].includes(state) ? reason ?? null : said({ level, decided_by, why: reason }), ...(["done", "started", "waiting"].includes(state) && sending(ctx, a.proposed.data.connector)) };
}

/** A follow-up set by hand is due. The rules' reminder speaks of a request for medicine, so this one has its own fixed sentence, for whoever set it.
 *  It goes out in their own name or, if they may send no messages, in that of the next one up. Inside a transaction. */
export function remind(ctx, f) {
  const by = f.done.data.proposed_by, to = ctx.directory.find(by.role, by.place), def = ctx.actions.get("message.staff"), name = f.place.split("/").at(-1);
  const as = to && (ctx.rights.may(ctx.rights.claimsFor({ id: "reminder", ...by }), def.policy_action, f.place).ok ? to : ctx.directory.up(to)), up = as && (ctx.directory.up(as) ?? to);
  const me = as && { kind: "rule", id: `follow-up-by-hand:${as.id}`, name: "Follow-up", role: as.role, place: as.place, reports_to: { role: up.role, place: up.place } };
  const due = ctx.emit("follow_up.due", { causes: [f.done.id], key: `due:${f.id}`, place: f.place, campaign: f.done.campaign, data: { follow_up: f.id, reason: f.done.data.text, by_hand: true, ...(me && { by: performerData(me) }) } });
  if (!me) return; // the post is vacant: it stands in the story
  const id = `act_${sha256(due.id).slice(0, 24)}`, input = { to: { role: to.role, place: to.place }, place: f.place, text: `You wanted to look at ${name} again. The time has come.` };
  const d = decide(ctx, { action: def.id, input, to, performer: me, entry: { level: "act" }, place: f.place, campaign: due.campaign, untrusted: true, facts: [], ownText: true });
  record(ctx, { id, def, d, data: contents(ctx, { id, action: def.id, def, to, input, place: f.place, performer: me }), performer: me, rule: null, causes: [due.id], extra: { list: "reminder" } });
}
