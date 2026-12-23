// Who may do what with a report, and which places they may see. The ONE place that decides; routes and schedules only ask.
//
// What a role may do comes from the access policy (rules.mjs). Who is asking comes from signin.mjs: a verified Keycloak token, or
// the X-Demo-Role header, which is a SIMULATION, NOT SECURITY. Simulated people and signed-in people never see each other's things.
import { PARTNER_AREA, SETTINGS } from "./config.mjs";
import { DEMO, roleKeys, rulesOf, setting } from "./rules.mjs";
import { holdsLink } from "./said.mjs";

export const SIMULATION =
  "Demo roles only. Anyone can pick any role, so this shows how permissions would work but does not protect anything.";

export class Refusal extends Error {
  constructor(status, code, message, extra = {}) { super(message); Object.assign(this, { status, code, extra }); }
}

export const can = (who, what) => rulesOf(who.role, who.tenant)?.can.has(what) === true;
export const canFile = (who, format) => rulesOf(who.role, who.tenant)?.files.has(format) === true;
export function mustFile(who, format) {
  must(who, "export");
  if (!canFile(who, format)) throw new Refusal(403, "ROLE_CANNOT", `${roleLabel(who)}s cannot make this kind of file.`, { format });
}
/** key -> { label, plain, can } for every role that works with reports. */
export const roles = (tenant = DEMO) => Object.fromEntries(roleKeys().map((key) => { const r = rulesOf(key, tenant); return [key, { label: r.label, plain: r.plain, can: [...r.can] }]; }));
export const roleLabel = (who) => rulesOf(who.role, who.tenant)?.label ?? "Someone without a role";

// ---- people ----------------------------------------------------------------------------------------------------
// Simulated people, by job title only. `area` is a place code, or "*" for everywhere. No area means no access.
const DEMO_PEOPLE = [
  { id: "national", role: "national", label: "National programme manager, Demo Country", area: "*" },
  { id: "state", role: "state", label: "State programme manager, Zemebodor", area: "Zemebodor" },
  { id: "state-2", role: "state", label: "State programme manager, Kelerizu", area: "Kelerizu" },
  { id: "district", role: "district", label: "District data officer, Belepim", area: "Zemebodor|Belepim" },
  { id: "district-2", role: "district", label: "District data officer, Kelodor", area: "Zemebodor|Kelodor" },
  { id: "supervisor", role: "supervisor", label: "Field supervisor, Belepim, Triavizu ward", area: "Zemebodor|Belepim|Triavizu" },
  { id: "supervisor-2", role: "supervisor", label: "Field supervisor, Kelodor, Pluarambo ward", area: "Zemebodor|Kelodor|Pluarambo" },
  { id: "partner", role: "partner", label: "Partner programme lead, Demo Partner", area: PARTNER_AREA },
  { id: "analyst", role: "analyst", label: "Data analyst, Demo support team", area: "Zemebodor" },
].map((p) => ({ ...p, tenant: DEMO, email: `${p.id}@example.org` }));
const byId = new Map(DEMO_PEOPLE.map((p) => [p.id, p]));
export const DEMO_IDS = DEMO_PEOPLE.map((p) => p.id);
/** For the menu of demo roles only: from the fixed list above, never from the accounts of a sign-in service. */
export const demoMenu = (role) => DEMO_PEOPLE.filter((p) => p.role === role).map((p) => ({ id: p.id, label: p.label, area: { code: demo(p).area, label: placeLabel(demo(p).area) } }));
/** The simulated person, with the policy's answers to the open questions applied to their area. */
const demo = (p) => p && { ...p, area: p.role === "supervisor" && rulesOf("supervisor")?.covers === "lga" ? p.area.split("|").slice(0, 2).join("|") : p.role === "analyst" && rulesOf("analyst")?.covers === "all" ? "*" : p.area };

// Signed-in people of each tenant with their rights as Keycloak has them now, filled by signin.mjs. No list means nobody can be named.
const lists = new Map();
export const setPeople = (tenant, list) => { if (list) lists.set(tenant, new Map(list.map((p) => [p.id, p]))); else lists.delete(tenant); };
// The sign-in of the request being answered, beside the person and never in anything saved, logged or sent back.
const tokens = new WeakMap();
const tickets = new WeakMap(); // the scheduler only: makes a new short ticket each time it is asked
export const withToken = (p, token) => { tokens.set(p, token); return p; };
/** How to tell another service who a file or a figure is for. A signed-in person has only their own token: without it, null. */
export const withTicket = (p, make) => { tickets.set(p, make); return p; };
/** How we can ask in this person's name: "ticket", "token", "demo", or null when we can't. */
export const howFor = (p) => tickets.has(p) ? "ticket" : tokens.has(p) ? "token" : p.signedIn || (p.tenant ?? DEMO) !== DEMO ? null : "demo";
export const headersFor = (p) => tickets.has(p) ? { authorization: `Acting ${tickets.get(p)()}` } : tokens.has(p) ? { authorization: `Bearer ${tokens.get(p)}` } : p.signedIn || (p.tenant ?? DEMO) !== DEMO ? null : { "x-demo-role": p.role, "x-demo-person": p.outside ? "partner" : p.id };
export const setPerson = (tenant, id, p) => { const l = lists.get(tenant); if (p) l?.set(id, p); else l?.delete(id); };
export const peopleKnown = (tenant) => tenant === DEMO || lists.has(tenant);
export const everyone = (tenant = DEMO) => tenant === DEMO ? DEMO_PEOPLE.map(demo) : [...(lists.get(tenant)?.values() ?? [])];
export const person = (id) => demo(byId.get(id)) ?? lists.get(String(id).split(":")[0])?.get(id);
export const peopleInRole = (role, tenant = DEMO) => everyone(tenant).filter((p) => p.role === role);
// First and last name as Keycloak has them, for picking somebody from a list. Beside the person, so no copy, log, message or saved row takes it along.
const names = new WeakMap();
export const withName = (p, name) => { const n = String(name ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 120); if (n) names.set(p, n); return p; };
/** The line to choose each person by: "name, role, place", with a number where two would be the same. Never a username, email or phone. */
export function linesFor(people) {
  const line = (p) => [names.get(p), p.label].filter(Boolean).join(", "), same = Map.groupBy(people, line);
  return new Map(people.map((p) => { const l = line(p), all = same.get(l).map((x) => x.id).sort(); return [p.id, { name: names.get(p) ?? null, line: all.length > 1 ? `${l} (${all.indexOf(p.id) + 1})` : l }]; }));
}
/** The same for people named on a report they both can open: looked up now, never kept. Somebody who has left has no name here, so their role stands. */
export const linesOf = (me, ids) => linesFor(me?.signedIn ? [...new Set(ids)].map(person).filter((p) => p?.signedIn && p.tenant === me.tenant) : []);
/** Whether this person may send the other one anything at all. */
export const mayServe = (me, p) => { try { mustReceive(me, p, p.role === "partner" ? "partner" : "internal"); return p.id !== me.id && hasData(p); } catch { return false; } };
/**
 * Whom this person may know of: themselves; national everyone of their tenant; a partner whoever shared something with them (`sharers`, ids); everybody else those they may send to.
 * Every list with people goes by it, and so does every id somebody types. What is set up already keeps going to whom it goes.
 */
export function knows(me, p, sharers = []) {
  if (!p || p.outside || p.tenant !== me.tenant) return false;
  if (p.id === me.id || me.role === "national") return true;
  if (me.role === "partner") return [...sharers].includes(p.id);
  if (!hasData(p) || meet(me, p) === undefined) return false;
  if (me.role === "supervisor" && !sameDistrict(me, p)) return false;
  return p.role !== "partner" || can(me, "share.partner");
}
export const nobodyCalled = (id) => new Refusal(422, "UNKNOWN_PERSON", `There is nobody called "${id}" you can send to.`);
/** Someone of the same tenant, by id or by username. */
export const colleague = (who, name) => { const p = person(name); return p?.tenant === who.tenant ? p : who.tenant === DEMO ? undefined : everyone(who.tenant).find((x) => x.username === name); };
export function mustKnowPeople(who) {
  if (!peopleKnown(who.tenant)) throw new Refusal(503, "PEOPLE_UNAVAILABLE", "The list of people can't be read from the sign-in service right now, so we can't check what they may see. Try again shortly, or share with a role.");
}

/** Someone outside the directory. In the simulation they get partner rules, the narrowest there are. */
export function outsider(email, tenant = DEMO) {
  if (tenant !== DEMO) throw new Refusal(422, "NO_SIGN_IN", "That address belongs to nobody who can sign in here, so we don't know what they may see.");
  return { id: `mail:${email}`, tenant, role: "partner", label: email, area: PARTNER_AREA, email, outside: true };
}

/** The simulation. X-Demo-Role is required; X-Demo-Person may pick a second person in the same role. */
export function identifyDemo(headers) {
  const role = String(headers["x-demo-role"] ?? "").trim(), known = roleKeys();
  if (!role) throw new Refusal(401, "NO_ROLE", "Pick a demo role first (header X-Demo-Role).", { roles: known });
  if (!known.includes(role)) throw new Refusal(401, "UNKNOWN_ROLE", "That demo role does not exist.", { roles: known });
  const id = String(headers["x-demo-person"] ?? "").trim() || role, p = person(id);
  if (!p || p.tenant !== DEMO || p.role !== role) throw new Refusal(401, "UNKNOWN_PERSON", "That demo person is not in this role.", { people: peopleInRole(role).map((x) => x.id) });
  return p;
}

/** The data service holds one tenant's records and can't tell tenants apart, so nobody else may read numbers. */
export const hasData = (who) => who.tenant === DEMO || who.rows === SETTINGS.dataTenant;
export function mustHaveData(who) { if (!hasData(who)) throw new Refusal(403, "NO_DATA", "There are no numbers for your organisation in this service yet."); }
/** A signed-in person works on the campaigns their sign-in names. null = no such limit (the simulation). */
export const worksOn = (who, campaign) => !who.campaigns || who.campaigns.includes(campaign);

const WORDS = {
  "report.create": "save reports", "share.app": "share reports", "share.everyone": "share with everyone", "share.email": "send reports out", "share.partner": "share with partners",
  schedule: "schedule reports", "schedule.others": "schedule reports for other people", "template.create": "make templates", "template.submit": "publish templates", "template.approve": "approve templates",
  "metric.propose": "propose metrics", "metric.approve": "approve metrics", export: "export reports", "audit.all": "see everyone's activity",
};
export function must(who, what) {
  if (!can(who, what)) throw new Refusal(403, "ROLE_CANNOT", `${roleLabel(who)}s cannot ${WORDS[what] ?? what}.`, { needs: what });
}

// ---- reports and templates -------------------------------------------------------------------------------------
// item: { kind, tenant, owner, audience, status, official_version, official_area, deleted }   grants: [{ who_kind: everyone|role|person, who, right }]

const matches = (who, g) => g.who_kind === "everyone" || (g.who_kind === "role" && g.who === who.role) || (g.who_kind === "person" && g.who === who.id);

/** The strongest right this person has: "own" | "edit" | "view" | null */
export function rightOn(who, item, grants) {
  if (item.deleted || item.tenant !== who.tenant) return null;
  if (who.role === "partner" && item.audience !== "partner") return null; // partners never see internal versions, whatever was shared
  if (item.owner === who.id) return "own";
  const mine = grants.filter((g) => matches(who, g));
  if (mine.some((g) => g.right === "edit") && who.role !== "partner") return "edit";
  if (mine.length) return "view";
  if (item.kind === "template" && item.official_version && meet(who, { area: item.official_area }) !== undefined)
    return can(who, "template.approve") && item.official_area === who.area ? "edit" : "view"; // national and state keep their own standards
  if (item.kind === "template" && item.status === "pending" && can(who, "template.approve")) return "view";
  return null;
}

export function mustSee(who, item, grants) {
  const right = item ? rightOn(who, item, grants) : null;
  // Same answer for "not there" and "not yours", so ids cannot be probed.
  if (!right) throw new Refusal(404, "NOT_FOUND", "This report does not exist, or it is not shared with you.");
  return right;
}
export function mustEdit(who, item, grants) {
  const right = mustSee(who, item, grants);
  if (right === "view") throw new Refusal(403, "VIEW_ONLY", "You can open this but not change it. Make a copy to change it.", { hint: "copy" });
  return right;
}
export function mustOwn(who, item, grants) {
  if (mustSee(who, item, grants) !== "own") throw new Refusal(403, "NOT_OWNER", "Only the owner can do this.");
}

export function mustGrant(who, item, g) {
  must(who, "share.app");
  if (g.who_kind === "everyone") {
    must(who, "share.everyone");
    if (item.audience === "partner") must(who, "share.partner"); // everyone includes partners for a partner version
  }
  if (g.who_kind === "role" && !roleKeys().includes(g.who)) throw new Refusal(422, "UNKNOWN_ROLE", `No role called "${g.who}".`);
  const to = g.who_kind === "person" ? colleague(who, g.who) : null;
  if (g.who_kind === "person" && !to) mustKnowPeople(who);
  if (g.who_kind === "person" && !to) throw new Refusal(422, "UNKNOWN_PERSON", `No person called "${g.who}".`);
  if (who.role === "supervisor" && (g.who_kind !== "person" || !sameDistrict(who, to))) throw ownDistrict();
  const role = g.who_kind === "role" ? g.who : g.who_kind === "person" ? to.role : null;
  if (role === "partner") {
    must(who, "share.partner");
    if (item.audience !== "partner")
      throw new Refusal(422, "INTERNAL_ONLY", "This is an internal report. Make a partner version before sharing it with partners.", { hint: "copy with audience partner" });
    if (g.right === "edit") throw new Refusal(422, "PARTNER_VIEW_ONLY", "Partners can only view.");
  }
}
const ownDistrict = () => new Refusal(403, "OWN_DISTRICT_ONLY", "Field supervisors can only share with people in their own district. Pick a person there.");
const district = (area) => { const p = String(area ?? "").split("|"); return p.length >= 2 ? p.slice(0, 2).join("|") : undefined; };
const sameDistrict = (a, b) => Boolean(district(a.area)) && district(a.area) === district(b.area);

/** May `to` receive this report from `sender`? Checked when it is set up and again each time it is sent. */
export function mustReceive(sender, to, audience, { scheduled = false } = {}) {
  if (to.tenant !== sender.tenant) throw new Refusal(422, "UNKNOWN_PERSON", "That person is not in your organisation.");
  // An address outside the directory has no rights to go by and can't sign in, so nothing can be worked out for it. The simulation shows it as a partner.
  if (to.outside && sender.signedIn) throw new Refusal(422, "NOT_IN_DIRECTORY", `${to.label} is not in the directory, so we can't tell what they may see. Download the partner version and send it yourself, or ask for an account for them.`);
  if (to.id !== sender.id) {
    must(sender, scheduled ? "schedule.others" : "share.email");
    if (sender.role === "supervisor" && !sameDistrict(sender, to)) throw ownDistrict();
    if (to.role === "partner") must(sender, "share.partner");
  }
  if (to.role === "partner" && audience !== "partner")
    throw new Refusal(422, "INTERNAL_ONLY", to.outside
      ? "This is an internal report, and that address is not in the directory. Use a partner version."
      : "This is an internal report. Partners can only get partner versions.");
  if (meet(sender, to) === undefined) throw new Refusal(422, "NO_SHARED_AREA", `${to.label} covers a different area, so there is nothing you can send them.`);
}
/** Who hears about it when a schedule stops because its owner lost access. */
export function nextUp(who) {
  const chain = { supervisor: ["district"], district: ["state"], state: ["national"], partner: ["state"], analyst: ["national"] }[who.role] ?? [];
  return everyone(who.tenant).find((p) => chain.includes(p.role) && (reaches(p, who.area) || p.area === "*"));
}
/** Whose activity this person may read: "all", or a test on another person. */
export const seesActivityOf = (who, other) => who.tenant === other?.tenant && (can(who, "audit.all") || who.id === other?.id || (who.role === "state" && Boolean(other) && other.area !== "*" && reaches(who, other.area)));

/** Approvals need someone other than the author. */
export function mustDecide(who, what, author) {
  must(who, what);
  if (author === who.id) throw new Refusal(403, "OWN_WORK", "Someone else has to approve your own work.");
}

// ---- places ----------------------------------------------------------------------------------------------------
const inside = (a, b) => Boolean(a && b) && (b === "*" || a === b || a.startsWith(`${b}|`));
export const reaches = (who, area) => inside(area, who.area);
/** The area both people may see: the smaller one. undefined = nothing in common. */
export function meet(a, b) { if (a.tenant && b.tenant && a.tenant !== b.tenant) return undefined; return inside(a.area, b.area) ? a.area : inside(b.area, a.area) ? b.area : undefined; }

export const LEVELS = ["state", "lga", "ward", "facility", "community"];
export const LEVEL_NAMES = ["State or county", "LGA or district", "Ward", "Health facility", "Community"];
export function placeLabel(path) {
  if (path === "*") return "All areas";
  if (!path) return "No area";
  const p = path.split("|"), last = p.at(-1);
  return p.length === 1 ? last : p.length === 2 ? last : `${last}${p.length === 3 ? " ward" : ""}, ${p[p.length === 3 ? 1 : 2]}${p.length > 3 ? " ward" : ""}`;
}

// ---- partner content -------------------------------------------------------------------------------------------
// Two marks are needed: the catalogue says `partnerSafe: true`, and the access policy opens the key to partners. Unmarked means
// internal, and so does a catalogue we cannot read.
let safeMeasures = new Set(), safeDimensions = new Set();
// The policy's "area_totals" (refusals, referrals, deaths): totals by area only, and never a count under the limit (lens.mjs checks the numbers).
const partnerRules = (tenant) => rulesOf("partner", tenant);
export const isSensitive = (key, tenant) => partnerRules(tenant)?.measures[key] === "area_totals";
const AREA_ONLY = new Set(["campaign", "area_campaign", "campaign_type", "cycle", "campaign_day", "country", "state", "lga", "project_boundary"]);
const same = (key) => key === "area_campaign" ? "campaign" : key; // the pack's second name for the campaign
const measureOk = (m, dims, tenant) => { const how = partnerRules(tenant)?.measures[m]; return safeMeasures.has(m) && (how === "shown" || (how === "area_totals" && dims.every((d) => AREA_ONLY.has(d)))); };
const dimensionOk = (d, tenant) => safeDimensions.has(d) && partnerRules(tenant)?.splits[same(d)] === "shown";
let ownTitles = new Map(), partTitles = new Set(), labels = new Map();
const offeredLabels = new Map();
const line = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
/** The title a partner sees anywhere. A typed one can quote a figure, so without its author's yes it is the template's own: the rule of the export service. */
export function partnerTitle(spec) {
  if (datedSpec(spec) && namesDays(spec.title)) spec = { ...spec, title: "" }; // it names days that partners' figures don't have
  const t = String(spec.title ?? "").replace(/\s+/g, " ").trim(), own = [...ownTitles.values()];
  if (own.includes(t) || t === PLAIN_TITLE || (t && spec.titleForPartners === true && !/\p{N}/u.test(t))) return t;
  return [spec.basedOn, ...(spec.sections ?? []).map((s) => s?.report)].map((k) => ownTitles.get(k)).find(Boolean) ?? PLAIN_TITLE;
}
const PLAIN_TITLE = "Campaign report";
const datedSpec = (spec) => Boolean(spec?.range) || (spec?.sections ?? []).some((s) => s?.query?.time);
/** Does a title speak of certain days? Over a partner's figures, which cover the whole campaign, that would be wrong. */
const namesDays = (t) => /\b(today|yesterday|daily|days?|weeks?)\b/i.test(line(t)) || NOT_FIGURES.slice(0, 3).some((x) => line(t).replace(x, "") !== line(t));
/** The data service's own names for measures and splits, for those the catalogue doesn't name. */
export const setOfferedLabels = (...lists) => { for (const list of lists) for (const [k, d] of list) if (d.label) offeredLabels.set(k, line(d.label)); };
export const labelsKnown = () => offeredLabels.size > 0;
/** A part's name made from its question, word for word as the export service makes it (neutral() in exporter/model.py). */
export function neutralTitle(q) {
  if (!q?.kind) return "Figures";
  const name = (k) => labels.get(k) || offeredLabels.get(k) || line(k), low = (t) => { const a = t.split(" ")[0]; return a.length > 1 && a === a.toUpperCase() && a !== a.toLowerCase() ? t : t.slice(0, 1).toLowerCase() + t.slice(1); }, by = (k) => ` by ${low(name(k))}`, m = q.measure ? name(q.measure) : "";
  if (q.kind === "breakdown") return `${m}${by(q.dimension)}${q.by ? ` and ${low(name(q.by))}` : ""}`;
  if (q.kind === "series") return `${m} each ${q.grain ?? "day"}${q.by ? by(q.by) : ""}`;
  if (q.kind === "points") return `${name(q.label || q.color || "place")} on the map`;
  return m || "List";
}
const MONTH = "(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\\b\\.?", DAY = "(?:0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?", YEAR = "20\\d\\d(?![\\d%]|[.,]\\d|\\s*%)";
const NOT_FIGURES = [ // dates and cycle numbers. Months need their capital, or "3 may have died" would pass as a date
  /\b20\d\d-[01]\d-[0-3]\d\b/g, new RegExp(`\\b${DAY}(?:\\s+${MONTH})?(?:\\s*(?:to|and|-|–)\\s*${DAY})?\\s+${MONTH}(?:,?\\s+${YEAR})?`, "g"), new RegExp(`\\b${MONTH}\\s+${DAY}(?![\\d%]|[.,]\\d|\\s*%)(?=,?\\s+${YEAR}|\\s*(?:$|[:;,.)–-]))(?:,?\\s+${YEAR})?`, "g"),
  /\bcycles\s+[1-9]\s*(?:to|and|-|–)\s*[1-9](?=\s*(?:$|[:;,.)](?!\d)))/gi, /\bcycle\s+[1-9](?![\d%]|[.,]\d|\s*%)/gi, new RegExp(`\\b${YEAR}`, "g"),
];
/** Does a typed part title hold a figure? Nobody can check words against the partner rules. */
export const holdsFigure = (t) => /\p{N}/u.test(NOT_FIGURES.reduce((x, r) => x.replace(r, " "), line(t)));
let ours = new Set(), ownValues = new Set(); // ownValues: what the catalogue's own filters look for, such as "3 Health facility"
/** Word for word from the catalogue: a sentence such as "Under 10 records, or none." holds nobody's figure. */
export const isOurs = (t) => ours.has(line(t));
/** What partners read of a text somebody typed: nothing, if it holds a figure. Saving refuses it too (mustBeClear); this covers what was saved before, or another way. */
const cleared = (t) => (holdsFigure(t) && !isOurs(t) ? "" : t ?? "");
/** The texts of a report that partners read as they are: [[its place, the text]]. Report titles and the headings of figures get a neutral name instead. */
const forPartners = (spec) => { const open = (x) => x.internalOnly === false; return [...(open(spec) ? [["subtitle", spec.subtitle]] : []), ...(spec.sections ?? []).filter(open).flatMap((s) => ["note", "text", "emptyText", ...(s.show === "text" ? ["title"] : [])].map((f) => [`${s.id}.${f}`, s[f]]))]; };
/** Before saving: a typed figure in such a text is refused. One that was there before may stay; `cleared` keeps it from them. Made into a partner version, all of them count as new. */
export function mustBeClear(spec, saved = null) {
  const old = new Map(saved?.audience === spec.audience ? forPartners(saved) : []), bad = forPartners(spec).find(([at, t]) => line(t) && !cleared(t) && line(t) !== line(old.get(at)));
  if (bad) throw new Refusal(422, "TEXT", `Partners read this ${bad[0] === "subtitle" ? "subtitle, so it" : "part, so its text"} can't hold a typed number. Dates and cycle numbers are fine.`, { at: bad[0] });
  return spec;
}
/** The campaign as a message names it when the data doesn't know it: partners don't get a typed name with a figure in it. */
export const campaignNamed = (reader, name) => (name && !(reader.role === "partner" && holdsFigure(name)) ? name : null);
/** The sender's own message: no web or mail address in it, and no typed number if it goes to partners. */
export function mustBeClearNote(note, toPartners = false) {
  if (note && holdsLink(note)) throw new Refusal(422, "TEXT", "Take the web or mail address out of your message. A report can't send people to an address nobody has checked.", { at: "note" });
  if (note && toPartners && holdsFigure(note)) throw new Refusal(422, "TEXT", "Partners would read your message, so it can't hold a typed number. Dates and cycle numbers are fine. Take the number out, or send it without your message to them.", { at: "note" });
  return note;
}
const NO_FIGURES = "It has a number in it, which could show a count that is hidden from partners. Dates and cycle numbers are fine.";
/** A part's title as a partner sees it: the author's only if the part is marked for partners, it is the catalogue's own, or they said yes to that title; and
    never one with a figure, unless it is the catalogue's. */
const partTitle = (s, yes) => { const t = line(s.title); return t && !(s.query?.time && namesDays(t)) && (partTitles.has(t) || ((s.internalOnly === false || yes.has(t)) && !holdsFigure(t))) ? t : s.show === "text" ? "Note" : neutralTitle(s.query); };
/** Typed titles nobody has said yes to: what to ask the author, once for the whole report. `notShown`: a report title with a number is never shown. */
export function titlesToConfirm(spec) {
  const yes = new Set(spec.titlesForPartners ?? []), t = line(spec.title), instead = partnerTitle(spec), titles = [], notShown = [], digits = /\p{N}/u.test(t);
  const DAYS = "It names certain days, and partners' figures cover the whole campaign.", dated = datedSpec(spec);
  if (t !== instead) dated && namesDays(t) ? notShown.push({ title: t, instead, why: DAYS }) : digits ? notShown.push({ title: t, instead, why: "Partners don't see a report title with a number in it." }) : titles.push({ title: t, instead });
  for (const s of spec.sections ?? []) {
    if (s.show === "text" || !s.query?.kind || (s.internalOnly !== undefined && s.internalOnly !== null && s.internalOnly !== false)) continue; // left out
    const own = line(s.title), other = partTitle(s, yes); if (!own || own === other || [...titles, ...notShown].some((x) => x.title === own)) continue;
    if (s.query.time && namesDays(own)) notShown.push({ title: own, instead: other, why: DAYS }); else if (holdsFigure(own)) notShown.push({ title: own, instead: other, why: NO_FIGURES }); else titles.push({ title: own, instead: other });
  }
  return { question: titles.length ? "Partners will see these titles. Is that all right for them?" : null, titles, notShown };
}
export function setPartnerSafe(catalogue) {
  partTitles = new Set((catalogue?.reports ?? []).flatMap((r) => r.sections ?? []).map((s) => line(s.title)).filter(Boolean));
  ownValues = new Set((catalogue?.reports ?? []).flatMap((r) => [...(r.filters ?? []), ...(r.sections ?? []).flatMap((s) => s.query?.filters ?? [])]).flatMap((f) => f.value).filter((v) => typeof v === "string"));
  ours = new Set((catalogue?.reports ?? []).flatMap((r) => [r.answers, ...(r.sections ?? []).flatMap((s) => [s.title, s.note, s.text, s.emptyText, ...Object.values(s.columnLabels ?? {})])]).filter((t) => typeof t === "string" && t).map(line));
  const grain = new Map((catalogue?.entities ?? []).map((e) => [e.key, e.grain ?? ""]));
  labels = new Map((catalogue?.entities ?? []).flatMap((e) => e.fields ?? []).filter((f) => f.label).map((f) => [f.key, line(f.label)]));
  for (const m of catalogue?.measures ?? []) if (m.label) labels.set(m.key, line(m.label) + (String(grain.get(m.entity) ?? "").endsWith(" and cycle") && /once per cycle/i.test(m.plain ?? "") && !/cycle/i.test(m.label) ? ", once per cycle" : ""));
  ownTitles = new Map((catalogue?.reports ?? []).filter((r) => typeof r.title === "string").map((r) => [r.key, r.title.replace(/\s+/g, " ").trim()]));
  safeMeasures = new Set((catalogue?.measures ?? []).filter((x) => x.partnerSafe === true).map((x) => x.key));
  safeDimensions = new Set((catalogue?.entities ?? []).flatMap((e) => e.fields ?? []).filter((f) => f.partnerSafe === true && !BELOW_LGA.has(f.key)).map((f) => f.key));
  // The pack's own keys for the same things: the campaign, and the LGA (the lowest place partners may see) with what is above it.
  if (safeDimensions.has("campaign")) safeDimensions.add("area_campaign").add("campaign_type");
  if (safeDimensions.has("project_boundary")) for (const k of ["lga", "state", "country"]) safeDimensions.add(k);
}
export const smallestCount = (tenant) => setting("partnerSmallestCount", tenant);
const COMMUNITY = new Set(["locality", "community"]);
const BELOW_LGA = new Set([...COMMUNITY, "area", "ward", "facility", "health_facility", "stock_place", "issue_place"]); // never for partners, even if marked by mistake
const DISTRIBUTOR = /distributor|cdd|(^|_)(team|user|worker|staff)(_|$)/;

const measuresOf = (q) => [q.measure, ...(q.measures ?? []), ...(q.compute?.steps ?? []).map((s) => s.to), q.size].filter((x) => typeof x === "string");
const dimensionsOf = (q, filters = []) => [q.dimension, q.by, q.color, q.label, q.orderBy?.key, ...(q.columns ?? []), ...(q.filters ?? []).map((f) => f?.dimension), ...filters.map((f) => f?.dimension)].filter((x) => typeof x === "string");

// Records whose position is a health facility's. Everything else with a position (visits, addresses) is somebody's home,
// even when it is coloured by ward, so this lists what is allowed rather than what is not.
const SITES = new Set(["facility_cycles", "facilities"]);
const PIN_PLACES = new Set(["facility", "ward", "lga", "state"]);
/** A map may show one pin per facility, ward, LGA or state. The place is in `label`, or in `color` when there is no label (the app writes both ways). */
function unsafeMap(q) {
  if (!SITES.has(q.entity)) return "it would show where households are; use a map of facilities, wards, districts or states";
  if (!PIN_PLACES.has(q.label ?? q.color)) return "a map needs one pin for each facility, ward, district or state";
  return null;
}

const seesDistributors = (who) => rulesOf(who.role, who.tenant)?.splits.distributor === "shown";
/** The policy's own word on every measure and split a query names. A key it doesn't list is hidden from everyone. */
function policyHides(who, q, filters) {
  const w = rulesOf(who.role, who.tenant), open = (x) => x && x !== "never";
  for (const m of measuresOf(q)) if (!open(w?.measures[m])) return "it uses a measure the access policy doesn't open to your role";
  for (const d of dimensionsOf(q, filters)) if (!open(w?.splits[same(d)]) && !open(w?.measures[d])) return `it uses a detail the access policy doesn't open to your role (${d})`;
  return null;
}
// Two texts that quote the whole campaign's average. The policy decides about them for everyone, the simulation included. The pack is
// getting versions without that average; as soon as the data has them they take the place of the hidden ones.
const NOTES = { issue_finding: "issue_finding_own", check_reason: "check_reason_own" }, FULL = Object.fromEntries(Object.entries(NOTES).map(([a, b]) => [b, a]));
/** May they read this detail? For anything but the two notes, the simulation shows it as before. */
export const mayRead = (who, key) => (!who.signedIn && !Object.hasOwn(NOTES, key)) || ["shown", "area_totals"].includes(rulesOf(who.role, who.tenant)?.splits[key]);
/** Leaves out single columns the policy hides, so the rest of a table stays. `has` says whether the data has a column. */
export function trimForPolicy(who, section, has = () => false) {
  const q = section.query ?? {}, w = rulesOf(who.role, who.tenant);
  if (!w || !Array.isArray(q.columns) || w.version === "partner") return { section, lost: [] };
  const open = (c) => who.signedIn ? ["shown", "area_totals"].includes(w.splits[same(c)] ?? w.measures[c]) : mayRead(who, c);
  // One version stands in for the other: when this person may not read it, or when the data release at hand doesn't have it.
  const all = [...new Set(q.columns.map((c) => NOTES[c] && (!open(c) || !has(c)) && has(NOTES[c]) && mayRead({ ...who, signedIn: true }, NOTES[c]) ? NOTES[c] : FULL[c] && !has(c) && has(FULL[c]) ? FULL[c] : c))];
  const lost = all.filter((c) => !open(c)), columns = all.filter((c) => !lost.includes(c));
  if (!lost.length && all.join() !== q.columns.join()) return { section: { ...section, query: { ...q, columns } }, lost };
  return lost.length && columns.length ? { section: { ...section, query: { ...q, columns } }, lost } : { section, lost: [] };
}

/** Why this role may not see a section (beyond its area), or null. */
export function hiddenFrom(who, section, reportFilters = []) {
  if (who.role === "partner") return unsafeForPartners(section, reportFilters, who.tenant);
  if (!section.query?.kind) return null;
  if (who.signedIn) { const why = policyHides(who, section.query, reportFilters); if (why) return why; }
  else if (dimensionsOf(section.query, reportFilters).some((d) => !mayRead(who, d))) return "it quotes the whole campaign's average";
  if (who.role !== "national") return null;
  const dims = dimensionsOf(section.query, reportFilters);
  if (!seesDistributors(who) && [...dims, section.query.entity].some((d) => DISTRIBUTOR.test(d ?? ""))) return "distributor rows are not open to national without asking";
  if (dims.some((d) => COMMUNITY.has(d))) return "national stops at wards and facilities; communities are seen by state and below";
  if (section.query.kind === "points") return unsafeMap(section.query);
  return null;
}

/** Why a partner may not see this section, or null. */
export function unsafeForPartners(section, reportFilters = [], tenant = DEMO) {
  const q = section.query ?? {};
  if (section.data) return "it holds fixed figures, which can't be checked for partners";
  if (!q.kind) return null;
  if (q.kind === "rows" || q.kind === "points") return "it lists single records or places";
  const dims = dimensionsOf(q, reportFilters);
  if (measuresOf(q).some((m) => !measureOk(m, dims, tenant))) return "it uses a measure not cleared for partners, or splits refusals, referrals or deaths by more than area";
  if (dims.some((d) => !dimensionOk(d, tenant))) return "it goes below district level or uses a detail not cleared for partners";
  return null;
}
export function mustSuitAudience(spec, tenant) {
  if (spec.audience !== "partner") return;
  for (const s of spec.sections) {
    const why = unsafeForPartners(s, spec.filters, tenant);
    if (why) throw new Refusal(422, "NOT_PARTNER_SAFE", `"${s.title}" cannot be in a partner version: ${why}.`, { section: s.id });
  }
}
/** Drops extra columns partners may not see, when the main one is fine. Returns the section and the measures it lost. */
export function trimForPartners(section, tenant) {
  const q = section.query ?? {}, more = q.measures ?? [];
  if (!more.length || q.compute || unsafeForPartners({ query: { ...q, measures: [], filters: [] } }, [], tenant)) return { section, lost: [] };
  const dims = dimensionsOf(q), lost = more.filter((m) => !measureOk(m, dims, tenant));
  if (!lost.length) return { section, lost };
  const { measures, ...rest } = q, keep = more.filter((m) => measureOk(m, dims, tenant));
  return { section: { ...section, query: { ...rest, ...(keep.length && { measures: keep }) } }, lost };
}
export const lostWords = (title, lost) => `"${title}" leaves out ${lost.length === 1 ? "a column" : `${lost.length} columns`} not cleared for partners (${lost.join(", ")}).`;
/** A partner version is built fresh from the safe sections; the rest are named, not silently dropped. Notes may quote internal figures, so they go too. */
// What people write can quote any figure, so a partner gets words only from a part marked for partners: `internalOnly: false`, the same mark
// the export service asks for. No mark means internal. A part marked internal goes as a whole, numbers too. Only keys named here pass.
const PARTNER_PART = ["id", "title", "show", "query", "internalOnly", "campaignTypes", "types", "report", "mapMeasure", "data", "overRange", "dropZeros", "mayBeEmpty", "part"], PARTNER_SPEC = ["range", "id", "title", "titleForPartners", "campaign", "audience", "theme", "orientation", "filters", "filled", "internalOnly"];
export const PARTNER_FIELDS = { report: PARTNER_SPEC, part: PARTNER_PART }; // who made a report and when is added from our own record, never from what was sent (store.mjs)
// The fields among them that aren't words have few shapes. Anything else in them was put there by hand, could hold a figure, and is left out.
const DAY_ONLY = /^20\d\d-[01]\d-[0-3]\d$/, key = (v) => (typeof v === "string" && /^[a-z][a-z_-]{0,40}$/i.test(v) ? v : undefined), yesOnly = (v) => (typeof v === "boolean" ? v : undefined), said = (v) => (v === null || (typeof v === "string" && (!v || cleared(v))) ? v : undefined), kinds = (v) => (Array.isArray(v) ? v.filter(key) : undefined);
const daysOf = (r) => (typeof r === "string" ? (/^last \d{1,3} days$/.test(r) || !holdsFigure(r) ? r : undefined) : r && DAY_ONLY.test(r.from) && DAY_ONLY.test(r.to) ? { from: r.from, to: r.to } : Number.isInteger(r?.last) && r.last > 0 && r.last < 400 ? { last: r.last } : undefined);
const SHAPES = { campaign: said, theme: (v) => (v ? key(v) : v), orientation: key, range: daysOf, filled: (f) => (f && typeof f === "object" ? tidied({ campaign: f.campaign, area: f.area, period: f.period }, { campaign: said, area: said, period: (v) => (v === null ? v : said(v) ?? daysOf(v)) }) : undefined),
  id: (v, i) => (typeof v === "string" && /^[\w-]{0,16}$/.test(v) ? v : `part${i + 1}`), report: (v) => (ownTitles.has(v) ? v : undefined), part: said, types: kinds, campaignTypes: kinds, mapMeasure: (v) => (labels.has(v) || offeredLabels.has(v) ? v : key(v)), overRange: key, dropZeros: yesOnly, mayBeEmpty: yesOnly, internalOnly: (v) => (v === null ? v : yesOnly(v)), titleForPartners: yesOnly, audience: (v) => (["internal", "partner"].includes(v) ? v : undefined) };
const tidied = (o, shapes = SHAPES, i = 0) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, shapes[k] && v !== undefined ? shapes[k](v, i) : v]).filter(([, v]) => v !== undefined));
/** Filters without anything but their three fields; null when a value holds a figure: without that filter the numbers would be about something else, so what it limits isn't shown. */
const plainFilters = (list) => { const out = (list ?? []).map((f) => ({ dimension: f.dimension, op: f.op, value: f.value })); return out.every((f) => key(f.dimension) && key(f.op) && [f.value].flat().every((v) => typeof v === "string" && (ownValues.has(v) || said(v) !== undefined))) ? out : null; };
const only = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
export const INTERNAL_PART = "A part not marked for partners was left out."; // without its title, which may hold a figure
export const TYPED = "A text with a typed number was left out for partners.";
/** A report as a partner may read it, before any rule about numbers: { spec, left }. `keepTitles`: for its author, who keeps their titles. */
export function wordsForPartners(spec, { keepTitles = false } = {}) {
  const sections = [], yes = new Set(Array.isArray(spec.titlesForPartners) ? spec.titlesForPartners : []); let left = 0, typed = 0; const pass = (t) => { if (line(t) && !cleared(t)) typed++; return cleared(t); };
  const shared = plainFilters(spec.filters);
  for (const [i, s] of (spec.sections ?? []).entries()) {
    const open = s.internalOnly === false, own = s.query?.filters ? plainFilters(s.query.filters) : [];
    if (!shared || !own) { typed++; continue; }
    if (!open && ((s.internalOnly !== undefined && s.internalOnly !== null) || s.show === "text")) { left++; continue; }
    if (s.show === "text" && s.text && !pass(s.text)) continue; // a heading with nothing under it says less than nothing
    sections.push({ ...tidied(only(s, PARTNER_PART), SHAPES, i), ...(s.query?.filters && { query: { ...s.query, filters: own } }), title: keepTitles && (s.show !== "text" || cleared(s.title)) ? s.title : partTitle(s, yes), ...(open && s.columnLabels && { columnLabels: Object.fromEntries(Object.entries(s.columnLabels).filter(([, v]) => pass(v))) }), ...(open && pass(s.emptyText) && { emptyText: s.emptyText }), note: open ? pass(s.note) : "", text: open ? cleared(s.text) : "" });
  }
  const kept = [...new Set(sections.map((s) => line(s.title)).filter((t) => yes.has(t)))];
  return { spec: { ...tidied(only(spec, PARTNER_SPEC)), ...(spec.filters && { filters: shared ?? [] }), ...(kept.length && { titlesForPartners: kept }), ...(ownTitles.has(spec.basedOn) && { basedOn: spec.basedOn }), title: partnerTitle(spec), subtitle: spec.internalOnly === false ? pass(spec.subtitle) : "", sections }, left, typed };
}
export function partnerVersion(whole, tenant) {
  const { spec, left, typed } = wordsForPartners(whole, { keepTitles: true }), hidden = [...Array(left).fill(INTERNAL_PART), ...Array(typed).fill(TYPED)], sections = [];
  for (const part of spec.sections) {
    const { section: s, lost } = trimForPartners(part, tenant);
    if (lost.length) hidden.push(lostWords(s.title, lost));
    const why = s.show === "text" ? null : unsafeForPartners(s, spec.filters, tenant);
    if (why) hidden.push(`"${s.title}" was left out: ${why}.`); else sections.push(s);
  }
  return { spec: { ...spec, title: whole.title, audience: "partner", sections }, hidden }; // whoever makes it keeps their own title; partners see partnerTitle
}

export function describe(who) {
  const w = rulesOf(who.role, who.tenant), small = smallestCount(who.tenant);
  return {
    id: who.id, role: who.role, label: who.label, plain: w.plain, email: who.email,
    area: { code: who.area, label: placeLabel(who.area) },
    signIn: who.signedIn ? { by: "token", tenant: who.tenant, username: who.username, campaigns: who.campaigns } : { by: "demo role", note: SIMULATION },
    limits: {
      partnerVersionsOnly: w.version === "partner", distributorRows: seesDistributors(who), dataQualityColumns: w.measures.duplicates === "shown", sql: w.sql,
      lowestPlace: { lga: "District", facility: "Ward or facility", community: "Community" }[w.lowest] ?? w.lowest, smallCounts: w.version === "partner" ? `Counts under ${small} are shown as "under ${small}"` : null,
    },
    files: [...w.files], can: Object.fromEntries(Object.keys(WORDS).map((k) => [k, can(who, k)])),
  };
}
export const accessEnds = () => setting("accessEndsWithCampaign");

// ---- parts with fixed figures (from a Superset dashboard) ------------------------------------------------------
// Their numbers were read once, with one person's access, and can't be narrowed. The server stamps who saved them; a stamp sent by a browser is ignored.
export const stampOf = (who) => ({ id: who.id, area: who.area ?? null, role: who.role, campaigns: who.campaigns ?? null });
/** Why these people may not open a fixed part, or null. */
export function hidesFixed(who, section) {
  if (!section.data) return null;
  if (section.data.withheld) return "its figures cover more than your own area";
  if (who.role === "partner") return "it holds fixed figures, which can't be checked for partners";
  const by = section.data.readBy;
  if (!by || typeof by !== "object" || !reaches(who, by.area)) return "its figures cover more than your own area";
  if (who.campaigns && !(by.campaigns ?? [null]).every((c) => who.campaigns.includes(c))) return "its figures cover campaigns that are not in your sign-in";
  const names = (section.data.columns ?? []).map((c) => String(typeof c === "string" ? c : c?.key ?? c?.name ?? ""));
  if (who.role === "national" && by.role !== "national" && names.some((n) => DISTRIBUTOR.test(n.toLowerCase()) || COMMUNITY.has(n.toLowerCase()))) return "it goes below the level open to national";
  return null;
}
/** The part without its figures, for someone who may change the report but not read this part. Saving puts the figures back. */
export const withhold = (section, why) => ({ ...section, data: { withheld: true, columns: [], rows: [] }, hiddenForYou: `Hidden for your role: ${why}.` });
