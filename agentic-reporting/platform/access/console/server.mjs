// The access console, http://127.0.0.1:8526. It answers from policy.yaml and shows what the last check and test found.
// Sign-in is Keycloak's. Everyone may ask about themselves; people with "Propose a change to this policy" may ask about their whole tenant.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { extname, join, normalize } from "node:path";
import { parse } from "yaml";
import { POLICY_FILE, PolicyError, ROOT, canDo, canSee, claimsOf, foldersOf, loadPolicy, pathText, placeText, resolve, roleRules, setting } from "../lib/policy.mjs";
import { openedLog } from "../lib/opened.mjs";
import { ChangeError, answerText, applyChange, compareRules, effects, peopleHit } from "../lib/change.mjs";
import { idOf, loadPeople } from "../lib/people.mjs";
import { partnerRows } from "../lib/partner.mjs";
import { openData } from "../lib/source.mjs";
import { LIMITS, NAMES, TOOLS } from "../lib/tools.mjs";
import { createSignIn, load } from "../../identity/lib/node/index.mjs";
import { openStore } from "./store.mjs";

import { ONLY_COPY, isOrdinary } from "../matrix/only-copy.mjs";
const HOST = process.env.ACCESS_HOST ?? "127.0.0.1", PORT = Number(process.env.ACCESS_PORT ?? 8526), BASE = process.env.ACCESS_URL ?? `http://${HOST}:${PORT}`;
if (HOST === "0.0.0.0") throw new Error("Bind to one address, not to all of them.");
import { toolState } from "./state.mjs";
const UI = join(import.meta.dirname, "ui"), SHARED = join(ROOT, "../../ui/shared"), CHECKED = join(ROOT, "state/check.json"), TESTED = join(ROOT, "state/matrix.json");
const signIn = createSignIn({ client: load("access-console"), baseUrl: BASE, audience: "access-console" }), store = openStore();
class No extends Error { constructor(status, message) { super(message); this.status = status; } }

const pack = parse(readFileSync(join(ROOT, "../../app/packs/campaign/pack.yaml"), "utf8")), labelOf = (l) => new Map((Array.isArray(l) ? l : Object.entries(l ?? {}).map(([key, x]) => ({ key, ...x }))).map((x) => [x.key, x.label ?? x.key]));
const LABEL = { measures: labelOf(pack.measures), splits: labelOf(pack.dimensions) }, name = (kind, k) => LABEL[kind].get(k) ?? k.replaceAll("_", " ");
let kept = null; // people are asked from Keycloak at most every 30 seconds
async function people(P) { if (!kept || kept.id !== P.id || Date.now() - kept.at > 30_000) kept = { id: P.id, at: Date.now(), ...await loadPeople(P) }; return kept; }
const json = (f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
const line = (P, path) => ({ ...pathText(P, path) });
const whoOf = (P, p) => resolve(P, claimsOf(p, p.tenant));

async function me(req) {
  const a = await signIn.access(req); if (!a) throw new No(401, "Sign in first.");
  const P = loadPolicy(), p = a.person, who = resolve(P, { tenant: p.tenant, preferred_username: p.username, realm_access: { roles: p.roles }, areas: p.areas, campaigns: p.campaigns });
  return { P, id: p.id, name: p.name, tenant: p.tenant, who, propose: canDo(P, who, "propose_access_change").ok, approve: canDo(P, who, "approve_access_change").ok, shared: P.data.shared_rules_kept_by === p.tenant };
}
async function subject(m, id) {
  const all = await people(m.P), list = [...all.people, ...all.broken].filter((p) => p.tenant === m.tenant);
  // The same answer for "not yours" and "nobody", so names of another tenant can't be probed.
  const p = list.find((x) => idOf(x) === id); if (!p || (!m.propose && id !== m.id)) throw new No(404, "There is nobody here by that name for you.");
  return p;
}
const need = (ok, text) => { if (!ok) throw new No(403, text); };
const roleOnly = (P, tenant, role) => ({ ok: true, tenant, rows: P.data.tenants[tenant].rows, places: "all", campaigns: Object.keys(P.data.tenants[tenant].campaigns), ...roleRules(P, tenant, role) });

function status(P) {
  const c = json(CHECKED), t = json(TESTED), tools = NAMES.map((key) => {
    const x = c?.tools?.[key], y = t?.tools?.[key], asked = (y?.checks ?? []).filter(isOrdinary); // attempts to get around the rules aren't counted: they belong on a copy
    return { key, label: TOOLS[key], ...toolState(x, y, P.id), down: x?.down ?? y?.down ?? null, total: x?.total ?? 0, how: y?.how ?? "not tested", passed: asked.filter((q) => q.ok).length, failed: asked.filter((q) => !q.ok && !q.known).length, known: y?.known ?? 0, notTested: y?.notTested ?? [], where: y?.where ?? null, testedAt: y?.at ?? null };
  });
  const k = json(join(ROOT, "state/keep.json"));
  return { tools, readers: c?.readers ?? [], carried: k ? { at: k.lastGood ?? null, ok: Boolean(k.ok), why: k.why ?? null } : null, checkedAt: c?.at ?? null, testedAt: t ? tools.map((x) => x.testedAt).filter(Boolean).sort()[0] ?? null : null, sinceCheck: Boolean(c && c.policy !== P.id), sinceTest: tools.some((x) => x.old), running: Object.keys(jobs) };
}
const jobs = {};
/** Runs ./access as its own process, so the console stays small and quick. */
function job(kind, args, done) {
  if (jobs[kind]) return false; let out = "", err = "";
  const p = jobs[kind] = spawn(process.execPath, [join(ROOT, "access.mjs"), ...args], { stdio: ["ignore", "pipe", "pipe"] }), t = setTimeout(() => p.kill(), 9 * 60_000);
  p.stdout.on("data", (x) => { out += x; }); p.stderr.on("data", (x) => { err = (err + x).slice(-1500); });
  p.on("close", (code) => { clearTimeout(t); delete jobs[kind]; done?.(code, out, err); }); return true;
}
const check = () => job("check", ["check", "--json"], (code, out, err) => { if (code === 0) { try { JSON.parse(out); writeFileSync(CHECKED + ".new", out); renameSync(CHECKED + ".new", CHECKED); return; } catch { /* below */ } } console.error("check failed:", err || out.slice(0, 300)); });

function explain(P, p, q) {
  const w = whoOf(P, p), steps = [], put = (ok, title, text, path, code) => steps.push({ ok, title, text, code: code ?? null, ...(path ? { line: line(P, path) } : {}) });
  if (!w.ok) { put(false, "Sign-in", w.text, w.path, w.code); return steps; }
  put(true, "Role", `${p.name} signs in as ${w.label.toLowerCase()} of ${w.tenantLabel}.`, ["roles", w.role]);
  const a = canDo(P, w, q.action); put(a.ok, "Action", a.text, a.path, a.code ?? "ACTION");
  if (q.measure) {
    const s = canSee(P, w, { measure: q.measure }), closed = s.code === undefined && !s.ok; if (!closed) put(s.ok, "Number", s.ok ? s.text.replace(/, for their own places\.$/, ".") : s.text, s.path, s.code);
    if (s.ok) for (const x of q.splits) { const r = canSee(P, w, { measure: q.measure, splits: [x] }); put(r.ok, `By ${name("splits", x).toLowerCase()}`, r.ok ? `${w.label}s may split by ${name("splits", x).toLowerCase()}.` : r.text, r.ok ? w.splits[x].listed : r.path, r.code); }
    if (q.campaign) { const ok = w.campaigns.includes(q.campaign); put(ok, "Campaign", ok ? `${q.campaign} is open, and is in their sign-in.` : `${q.campaign} is not in their sign-in, or it has ended.`, ["tenants", w.tenant, "campaigns"], "OTHER_CAMPAIGN"); }
  }
  if (w.version !== "none") {
    const own = `${p.name} covers ${w.places === "all" ? "the whole campaign" : placeText(w.places)}.`;
    if (q.place) { const r = canSee(P, w, { measure: "target", place: q.place }), out = r.code === "OTHER_PLACE"; put(!out, "Place", out ? `${q.place.split("/").at(-1)} is outside. ${own}` : own, w.coversPath, "OTHER_PLACE"); }
    else put(true, "Place", `${own} Nothing else is shown.`, w.coversPath);
    if (w.smallCounts && q.measure) put(true, "Small numbers", `Counts from 1 to ${w.smallCounts.under - 1} are left out.`, w.smallCounts.path);
  }
  return steps;
}
const HELP = { OTHER_PLACE: "Places are set in Keycloak. Ask an access administrator to change them.", NO_AREA: "Give this person a place in Keycloak.", WRONG_AREA: "Correct this person's place in Keycloak.", NO_ROLE: "Give this person one of the known roles in Keycloak.", TWO_ROLES: "Take one of the roles away in Keycloak.", NO_CAMPAIGN: "Give this person a campaign in Keycloak.", OTHER_CAMPAIGN: "Campaigns are set in Keycloak. If it has ended, its numbers are closed." };

let base = null;
async function facts(P, Q) { // table columns and partner totals, for working out the effect of a change
  const d = await openData(); try {
    const part = async (R) => { const o = {}; for (const [c, T] of Object.entries(R.data.tenants)) o[c] = (await partnerRows(R, c, T.rows, setting(R, c, "partner_smallest_count").value, d.all)).rows; return o; };
    const key = P.id; if (base?.key !== key) base = { key, partner: await part(P) };
    return { tables: Object.fromEntries(Object.entries(d.columns).map(([k, v]) => [k, v.map((x) => x.name)])), partnerA: base.partner, partnerB: await part(Q) };
  } finally { d.close(); }
}
async function preview(P, change, tenant) {
  const c = applyChange(P, change), cmp = compareRules(P, c.P), who = await people(P), f = await facts(P, c.P), eff = effects(P, c.P, { people: who.people, ...f });
  const hit = peopleHit(P, c.P, who.people, cmp), mine = hit.filter((x) => x.p.tenant === tenant);
  return { title: c.title, shared: c.shared, line: c.line, before: c.before, after: c.after, wider: cmp.wider, gains: cmp.gains.filter((x) => x.tenant === tenant), losses: cmp.losses.filter((x) => x.tenant === tenant),
    people: mine.map((x) => ({ id: idOf(x.p), name: x.p.name, role: x.after.label ?? x.before.label, gains: x.gains, losses: x.losses })), elsewhere: hit.length - mine.length, tenants: Object.keys(P.data.tenants).length,
    tools: NAMES.map((k) => ({ key: k, label: TOOLS[k], count: eff[k].length, lines: eff[k].filter((x) => !x.tenant || x.tenant === tenant).slice(0, 8).map((x) => `${{ add: "New", change: "Changed", remove: "Removed" }[x.do]}: ${x.plain}`) })), next: c.P,
    note: change.kind === "see" && change.what === "measures" && change.role === "partner" && change.show !== "never" && !eff.superset.length ? "Partners get ready-made totals in Superset and ClickHouse, and those don't hold this number yet. After this change they see it in the app only, until someone adds it to the partner table." : null };
}
const shown = ({ next, ...x }) => x;
const sameChange = (a, b) => a.after === b.after && a.wider === b.wider && JSON.stringify([a.gains, a.losses]) === JSON.stringify([b.gains, b.losses]);
const expired = (P, c) => ["proposed", "approved"].includes(c.state) && Date.now() - Date.parse(c.approvedAt ?? c.at) > P.data.time_limits.approved_change_days * 864e5;

/** Is the timer (hack-access-keep, see the README) still carrying Keycloak's people into the tools in time? null: yes. */
function late(P) {
  const most = P.data.limits?.tools_follow_keycloak_minutes ?? 10; let k; try { k = JSON.parse(readFileSync(join(ROOT, "state/keep.json"), "utf8")); } catch { return "It isn't known when Keycloak's roles were last carried into ClickHouse and Superset."; }
  if (!k.lastGood || Date.now() - Date.parse(k.lastGood) > most * 60_000) return `Keycloak's roles were last carried into ClickHouse and Superset ${k.lastGood ? `at ${new Date(k.lastGood).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "at an unknown time"}. The policy allows ${most} minutes, so someone may still have an old role there.${k.why ? ` Reason: ${k.why}` : ""}`;
  return k.ok ? null : `The last try to carry Keycloak's roles into the tools failed. It is tried again every 5 minutes. Reason: ${k.why}`;
}
const routes = {
  "GET /api/start": async (m) => {
    const P = m.P, all = await people(P), list = [...all.people, ...all.broken].filter((p) => p.tenant === m.tenant && (m.propose || idOf(p) === m.id)), w = Object.fromEntries(Object.keys(P.data.roles).map((r) => [r, P.data.roles[r].label]));
    const places = new Set(all.people.filter((p) => p.tenant === m.tenant).flatMap((p) => p.areas ?? []).filter((a) => a !== "*").flatMap((a) => a.split("/").map((_, i, x) => x.slice(0, i + 1).join("/"))));
    return { me: { id: m.id, name: m.name, role: m.who.label ?? null, tenant: m.tenant, tenantLabel: P.data.tenants[m.tenant]?.label ?? m.tenant, propose: m.propose, approve: m.approve, shared: m.shared, trouble: m.who.ok ? null : m.who.text }, peopleFrom: all.source, peopleLive: all.live,
      people: list.map((p) => { const x = whoOf(P, p); return { id: idOf(p), name: p.name, role: x.label ?? null, roleKey: x.role ?? null, places: x.ok ? (x.version === "none" ? "No numbers" : placeText(x.places)) : null, trouble: x.ok ? null : x.text }; }),
      roles: w, actions: Object.entries(P.data.actions).map(([k, a]) => ({ key: k, label: a.label })), campaigns: Object.keys(P.data.tenants[m.tenant]?.campaigns ?? {}), places: m.propose ? [...places].sort() : [],
      measures: Object.entries(P.data.measures).map(([g, x]) => ({ group: g, label: x.label, keys: x.keys.map((k) => ({ key: k, label: name("measures", k) })) })), splits: Object.entries(P.data.splits).map(([g, x]) => ({ group: g, label: x.label, keys: x.keys.map((k) => ({ key: k, label: name("splits", k) })) })),
      status: status(P), late: m.propose ? late(P) : null, waiting: m.approve ? store.list.filter((c) => c.tenant === m.tenant && c.state === "proposed" && c.by !== m.id && !expired(P, c)).length : 0 };
  },
  "GET /api/why": async (m, q) => {
    const p = await subject(m, q.get("person")), action = q.get("action") || "view", measure = q.get("measure") || null, splits = q.getAll("split").filter(Boolean).slice(0, 3);
    const steps = explain(m.P, p, { action, measure, splits, place: q.get("place") || null, campaign: q.get("campaign") || null }), stop = steps.find((s) => !s.ok), w = whoOf(m.P, p);
    let propose = null; if (stop && m.propose && w.ok) { const g = stop.code; propose = g === "ACTION" ? { kind: "action", role: w.role, action, allow: true } : g === "HIDDEN_MEASURE" ? { kind: "see", what: "measures", role: w.role, group: w.measures[measure].group, show: w.version === "partner" ? "area_totals" : "shown" } : g === "HIDDEN_SPLIT" ? (() => { const x = splits.map((s) => w.splits[s]).find((s) => s.how === "never"); return x.group === "places" ? null : { kind: "see", what: "splits", role: w.role, group: x.group, show: "shown" }; })() : null; }
    if (propose) try { applyChange(m.P, propose); } catch { propose = null; }
    const others = stop && m.propose ? (await people(m.P)).people.filter((x) => x.tenant === m.tenant && x !== p && explain(m.P, x, { action, measure, splits, place: q.get("place") || null, campaign: q.get("campaign") || null }).every((s) => s.ok)).map((x) => ({ id: idOf(x), name: x.name, role: whoOf(m.P, x).label })) : [];
    return { ok: !stop, person: { id: idOf(p), name: p.name }, steps, decides: stop ?? steps.find((s) => s.title === "Number") ?? steps.find((s) => s.title === "Action") ?? steps.at(-1), help: HELP[stop?.code] ?? null, propose, others, only: !stop && w.version !== "none" ? (w.places === "all" ? "For the whole campaign." : `Only for ${placeText(w.places)}.`) : null };
  },
  "GET /api/person": async (m, q) => {
    const P = m.P, p = await subject(m, q.get("id")), w = whoOf(P, p), t = json(TESTED);
    const tests = NAMES.map((k) => { const c = t?.tools?.[k]?.checks.filter((x) => x.person === idOf(p) && isOrdinary(x)) ?? []; return { key: k, label: TOOLS[k], n: c.length, wrong: c.filter((x) => !x.ok && !x.known).length, how: t?.tools?.[k]?.how ?? "not tested" }; });
    const head = { id: idOf(p), name: p.name, role: w.label ?? null, roleKey: w.role ?? null, plain: w.plain ?? null, from: (await people(P)).source, tests, testedAt: t?.at ?? null };
    if (!w.ok) return { ...head, ok: false, trouble: w.text, line: line(P, w.path), help: HELP[w.code] ?? null, held: { roles: p.roles ?? [], areas: p.areas ?? [], campaigns: p.campaigns ?? [] } };
    const see = (kind) => Object.entries(P.data[kind]).map(([g, x]) => { const k = x.keys.map((y) => w[kind][y]), how = ["shown", "area_totals", "never"].find((h) => k.some((y) => y.how === h)), some = new Set(k.map((y) => y.how)).size > 1; return { group: g, label: x.label, how, some, hidden: some ? x.keys.filter((y) => w[kind][y].how === "never").map((y) => name(kind, y)) : [], line: line(P, (k.find((y) => y.how === how) ?? k[0]).path), examples: x.keys.slice(0, 4).map((y) => name(kind, y)) }; });
    const files = w.version === "none" ? [] : Object.keys(P.data.files).flatMap((b) => foldersOf(P, w, b).map((f) => `${b}/${f.prefix}`));
    return { ...head, ok: true, places: w.version === "none" ? null : placeText(w.places), everywhere: w.places === "all", lowest: w.version === "none" ? null : P.data.place_names[w.lowest], placesLine: line(P, w.coversPath), campaigns: w.campaigns.map((c) => ({ name: c, until: P.data.tenants[w.tenant].campaigns[c].last_day })), numbers: w.version !== "none", partner: w.version === "partner", smallCounts: w.smallCounts?.under ?? null,
      measures: w.version === "none" ? [] : see("measures"), splits: w.version === "none" ? [] : see("splits"), can: Object.keys(P.data.actions).map((a) => { const x = canDo(P, w, a); return { key: a, label: P.data.actions[a].label, ok: x.ok, only: x.only ?? null, line: line(P, x.path) }; }), files };
  },
  "GET /api/data": async (m, q) => {
    need(m.propose, "Only people who look after access may ask about other people."); const P = m.P, measure = q.get("measure"), splits = q.getAll("split").filter(Boolean).slice(0, 3), all = (await people(P)).people.filter((p) => p.tenant === m.tenant);
    const rows = Object.entries(P.data.roles).map(([k, r]) => { const x = canSee(P, roleOnly(P, m.tenant, k), { measure, splits }), mine = all.filter((p) => p.roles.includes(k)); return { role: k, label: r.label, ok: x.ok, text: r.version === "none" ? "Access administrators see no campaign numbers." : x.text, line: line(P, x.path), small: x.smallCounts?.under ?? null, people: mine.map((p) => { const w = whoOf(P, p); return { id: idOf(p), name: p.name, places: w.version === "none" ? null : placeText(w.places) }; }) }; });
    return { rows };
  },
  "GET /api/roles": async (m) => {
    need(m.propose, "Only people who look after access may see every role."); const P = m.P, rules = Object.fromEntries(Object.keys(P.data.roles).map((r) => [r, roleRules(P, m.tenant, r)]));
    const see = (kind) => Object.entries(P.data[kind]).map(([g, x]) => ({ group: g, label: x.label, roles: Object.fromEntries(Object.entries(rules).map(([r, w]) => { const k = x.keys.map((y) => w[kind][y]), how = ["shown", "area_totals", "never"].find((h) => k.some((y) => y.how === h)); return [r, { how, some: new Set(k.map((y) => y.how)).size > 1, line: line(P, (k.find((y) => y.how === how) ?? k[0]).path) }]; })) }));
    return { roles: Object.entries(P.data.roles).map(([k, r]) => ({ key: k, label: r.label, plain: r.plain, version: r.version, covers: rules[k].covers, lowest: P.data.place_names[r.lowest] })), actions: Object.entries(P.data.actions).map(([k, a]) => ({ key: k, label: a.label, roles: Object.fromEntries(Object.entries(rules).map(([r, w]) => [r, { ok: w.actions[k].ok, only: w.actions[k].only, line: line(P, w.actions[k].path) }])) })), measures: see("measures"), splits: see("splits"),
      questions: Object.entries(P.data.open_questions).map(([k, x]) => { const s = setting(P, m.tenant, k), other = [x.now, x.looser].find((v) => v !== s.value) ?? (typeof s.value === "boolean" ? !s.value : null); return { key: k, ask: x.ask, now: answerText(k, s.value), other: other === null ? null : answerText(k, other), otherValue: other, looser: s.value === x.looser, own: s.path[0] === "tenants", setBy: x.set_by ?? null, line: line(P, s.path) }; }) };
  },
  "GET /api/tools": async (m) => {
    need(m.propose, "Only people who look after access may see the tools."); const c = json(CHECKED), t = json(TESTED);
    const mine = (x) => !x.tenant || x.tenant === m.tenant;
    return { status: status(m.P), tools: NAMES.map((k) => { const checks = (t?.tools?.[k]?.checks ?? []).filter((x) => x.person.startsWith(`${m.tenant}.`)); return { key: k, label: TOOLS[k], differences: (c?.tools?.[k]?.changes ?? []).filter(mine).slice(0, 30), notes: c?.tools?.[k]?.notes ?? [], limits: LIMITS[k], questions: checks.filter(isOrdinary).length, onlyCopy: ONLY_COPY[k], tries: checks.filter((x) => !isOrdinary(x)).map((x) => ({ who: x.name, question: x.question, got: x.got, ok: x.ok, known: x.known ?? false, why: x.why ?? null })), wrong: checks.filter((x) => !x.ok).map((x) => ({ who: x.name, question: x.question, want: x.want, got: x.got, known: x.known ?? false, why: x.why ?? null })) }; }) };
  },
  "POST /api/check": async (m) => { need(m.propose, "Only people who look after access may start a check."); check(); return { status: status(m.P) }; },
  "POST /api/test": async (m) => { need(m.propose, "Only people who look after access may start the test."); if (job("test", ["test"], (code, out, err) => { if (code === 2 || err) console.error("test:", err); })) store.audit(m.id, "started the test"); return { status: status(m.P) }; },
  "GET /api/changes": async (m) => {
    need(m.propose, "Only people who look after access may see changes."); const all = await people(m.P), nm = (id) => [...all.people, ...all.broken].find((p) => idOf(p) === id)?.name ?? id;
    return { changes: store.list.filter((c) => c.tenant === m.tenant).map((c) => ({ ...c, state: expired(m.P, c) ? "expired" : c.state, byName: nm(c.by), approvedByName: c.approvedBy ? nm(c.approvedBy) : null, mine: c.by === m.id })).reverse(), history: store.history().filter((h) => h.who.startsWith(`${m.tenant}.`)).slice(0, 40).map((h) => ({ ...h, name: nm(h.who) })), days: m.P.data.time_limits.approved_change_days };
  },
  "POST /api/changes/preview": async (m, _, b) => { need(m.propose, "Your role may not propose changes."); return shown(await preview(m.P, b.change, m.tenant)); },
  "POST /api/changes": async (m, _, b) => {
    need(m.propose, "Your role may not propose changes."); const v = await preview(m.P, b.change, m.tenant), why = String(b.why ?? "").trim().slice(0, 500);
    need(m.shared || !v.shared, `The rules shared by all tenants are kept by ${m.P.data.tenants[m.P.data.shared_rules_kept_by].label}. You can change your own tenant's answers.`);
    if (!why) throw new No(422, "Say why, so the second person can judge it."); if (store.list.some((c) => c.tenant === m.tenant && c.state !== "applied" && ["proposed", "approved"].includes(c.state) && !expired(m.P, c) && c.view.after === v.after)) throw new No(409, "This change is already waiting.");
    const c = { id: randomUUID().slice(0, 8), tenant: m.tenant, change: b.change, view: shown(v), why, by: m.id, at: new Date().toISOString(), state: v.wider ? "proposed" : "approved", approvedBy: null, ...(v.wider ? {} : { narrower: true, approvedAt: new Date().toISOString() }) };
    store.list.push(c); store.save(); store.audit(m.id, "proposed", { change: c.id, title: v.title, why }); return { change: c };
  },
  "POST /api/changes/act": async (m, _, b) => {
    const c = store.list.find((x) => x.id === b.id && x.tenant === m.tenant); if (!c) throw new No(404, "There is no such change."); if (expired(m.P, c)) throw new No(409, "This change waited too long. Propose it again.");
    const is = (...s) => { if (!s.includes(c.state)) throw new No(409, `This change is already ${c.state}.`); };
    if (b.act === "withdraw") { is("proposed", "approved"); need(c.by === m.id, "Only the person who proposed it can take it back."); c.state = "withdrawn"; }
    else if (b.act === "approve" || b.act === "decline") { is("proposed"); need(m.approve, "Your role may not approve changes."); need(c.by !== m.id, "A second person must do this: nobody approves their own proposal."); if (b.act === "approve") { const now = await preview(m.P, c.change, m.tenant); if (!sameChange(now, c.view)) throw new No(409, "The policy has changed since this was proposed, and it would now do something else. Propose it again."); } c.state = b.act === "approve" ? "approved" : "declined"; c.approvedBy = m.id; c.approvedAt = new Date().toISOString(); }
    else if (b.act === "apply") {
      is("approved"); need(m.propose, "Your role may not apply changes."); if (jobs.apply) throw new No(409, "Another change is being applied. Try again in a minute.");
      const P = loadPolicy(), now = await preview(P, c.change, m.tenant); need(m.shared || !now.shared, "The shared rules are kept by another tenant."); if (!sameChange(now, c.view)) throw new No(409, "The policy has changed since this was approved, and it would now do something else. Propose it again."); if (now.wider && !(c.approvedBy && c.approvedBy !== c.by)) throw new No(403, "Wider access needs a second person first.");
      const old = POLICY_FILE + ".before"; copyFileSync(POLICY_FILE, old); writeFileSync(POLICY_FILE + ".new", now.next.text); chmodSync(POLICY_FILE + ".new", statSync(POLICY_FILE).mode & 0o777); renameSync(POLICY_FILE + ".new", POLICY_FILE);
      c.state = "applying"; c.appliedBy = m.id; c.appliedAt = new Date().toISOString(); kept = null;
      job("apply", ["apply"], (code, out, err) => { c.state = code === 0 ? "applied" : "applied in part"; c.result = (out + err).split("\n").filter((l) => l && !/^\s+note:/.test(l)).slice(0, 30); store.save(); store.audit(m.id, code === 0 ? "finished applying" : "applied in part", { change: c.id, title: c.view.title }); check(); });
    } else throw new No(422, "There is no such step.");
    store.save(); store.audit(m.id, { withdraw: "took back", approve: "approved", decline: "declined", apply: "started applying" }[b.act], { change: c.id, title: c.view.title }); return { change: c };
  },
};
// A change that was being applied when the console stopped: the policy is written, the tools may not have followed.
for (const c of store.list) if (c.state === "applying") { c.state = "applied in part"; c.result = ["The console stopped while this was being applied. Run ./access apply."]; store.save(); }

const TYPE = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
const SAFE = { "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "x-frame-options": "DENY", "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" };
const AWAY = `<!doctype html><html lang="en" data-theme="digit"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Access</title><link rel="stylesheet" href="/shared/tokens.css"><link rel="stylesheet" href="/shared/digit.css"><link rel="stylesheet" href="/app.css"></head><body class="dg-page"><main class="dg-main"><h1 class="dg-title">Access</h1><div class="dg-alert" data-kind="error"><strong>Your sign-in can't be checked right now</strong><p>Nothing is shown until it can be. Try again in a minute.</p></div><p><a class="dg-link" href="/">Try again</a></p></main></body></html>`;
const send = (res, status, body, more = {}) => res.writeHead(status, { ...SAFE, "cache-control": "no-store", "content-type": "application/json", ...more }).end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
function file(res, dir, path) { const f = normalize(join(dir, path)); if (!f.startsWith(dir + "/") || !TYPE[extname(f)] || !existsSync(f) || !statSync(f).isFile()) return send(res, 404, { error: "Not found." }); return send(res, 200, readFileSync(f), { "content-type": TYPE[extname(f)], "cache-control": dir === SHARED ? "max-age=300" : "no-cache" }); }
const body = (req) => new Promise((ok, no) => { let s = ""; req.on("data", (x) => { s += x; if (s.length > 20_000) { no(new No(413, "That is too much.")); req.destroy(); } }); req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch { no(new No(400, "That request can't be read.")); } }); });

// Who opened what, by id: a person, a proposed change, or a page of this console. What somebody typed isn't noted.
const note = openedLog(join(process.env.ACCESS_STATE ?? join(ROOT, "state"), "opened"));
const thing = (path, q, b, out) => path === "/api/person" ? `person:${q.get("id")}` : path === "/api/why" ? `person:${q.get("person")}` : path === "/api/changes/act" ? `change:${b?.id}` : path === "/api/changes" && out?.change ? `change:${out.change.id}` : `page:${path.slice(5)}`;
async function noted(req, path, q, m, run) {
  const b = req.method === "POST" ? await body(req) : null, what = req.method === "POST" && !path.endsWith("/preview") ? "change" : "open", say = (out, refused) => note({ tenant: m.tenant, person: m.id, what, things: [thing(path, q, b, out)], refused });
  try { const out = await run(m, q, b); say(out, false); return out; } catch (e) { if ([403, 404].includes(e?.status)) say(null, true); throw e; }
}
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, BASE), path = decodeURIComponent(url.pathname);
    if (path === "/health") { let ok = true; try { loadPolicy(); } catch { ok = false; } return send(res, ok ? 200 : 503, { ok, ...(ok ? {} : { why: "The policy can't be read, so nobody has access." }) }); }
    if (path.startsWith("/shared/")) return file(res, SHARED, path.slice(8));
    if (await signIn.handle(req, res)) return;
    if (path.startsWith("/api/")) { const run = routes[`${req.method} ${path}`]; const m = await me(req); if (!run) throw new No(404, "There is no such address."); return send(res, 200, await noted(req, path, url.searchParams, m, run)); }
    if (req.method !== "GET") throw new No(405, "Only reading is possible here.");
    if (/^\/[\w-]+\.(js|css)$/.test(path)) return file(res, UI, path.slice(1));
    // Keycloak away: say so. Sending the person on to sign in would only lead them to the same Keycloak.
    if (!await signIn.person(req).catch((e) => { if (e.status === 503) throw e; return null; })) return res.writeHead(302, { ...SAFE, location: signIn.loginUrl(path + url.search) }).end();
    return file(res, UI, "index.html");
  } catch (e) {
    if (e?.status === 503 && !(req.url ?? "").startsWith("/api/")) return send(res, 503, AWAY, { "content-type": "text/html; charset=utf-8", "retry-after": "10" });
    const known = e instanceof No || e instanceof ChangeError || typeof e.status === "number"; if (!known && !(e instanceof PolicyError)) console.error(e);
    send(res, e instanceof ChangeError ? 422 : e instanceof PolicyError ? 503 : known ? e.status : 500, { error: e instanceof PolicyError ? "The access policy can't be read right now, so nobody has access." : known ? e.message : "Something went wrong here. Nothing was changed." });
  }
});
server.listen(PORT, HOST, () => console.log(`access console on ${BASE}`));
if (process.env.ACCESS_CHECKS !== "off") { const old = () => Date.now() - Date.parse(json(CHECKED)?.at ?? 0) > 25 * 60_000; setTimeout(() => old() && check(), 5000).unref(); setInterval(check, 30 * 60_000).unref(); }
