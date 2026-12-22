// One change to the policy: made as a single-line edit so the comments stay, judged wider or narrower, and shown for every tool.
import { isDeepStrictEqual } from "node:util";
import { compileClickhouse, diff, hash } from "./compile.mjs";
import { compileShare } from "./tool-share.mjs";
import { compileStorage } from "./tool-storage.mjs";
import { compileSuperset } from "./tool-superset.mjs";
import { PolicyError, claimsOf, parsePolicy, resolve, roleRules, setting } from "./policy.mjs";

export class ChangeError extends Error {}
const SHOW = ["never", "area_totals", "shown"];
const list = (a) => `[${a.join(", ")}]`, lower = (s) => s[0].toLowerCase() + s.slice(1), has = (o, k) => typeof k === "string" && Object.hasOwn(o, k);

/** change -> { text, P, title, shared }. Refuses anything that isn't one of the four kinds of change. */
export function applyChange(P, c) {
  const data = structuredClone(P.data), lines = P.text.split("\n"), roles = data.roles; let at, edit, title, shared = true;
  const role = () => { if (!has(roles, c.role)) throw new ChangeError("There is no such role."); return roles[c.role].label; };
  const swap = (from, to) => (l) => { const i = l.indexOf(from); if (i < 0) throw new ChangeError("That line of the policy isn't written the usual way. Change it in the file."); return l.slice(0, i) + to + l.slice(i + from.length); };
  if (c?.kind === "action") {
    if (!has(data.actions, c.action) || typeof c.allow !== "boolean") throw new ChangeError("There is no such action.");
    const a = data.actions[c.action], who = role(), before = [...a.who]; if (before.includes(c.role) === c.allow) throw new ChangeError(`The policy already says that.`);
    if (c.allow && roles[c.role].version === "none" && !["manage_people", "propose_access_change", "approve_access_change"].includes(c.action)) throw new ChangeError(`${who}s see no campaign numbers, so this action would give them nothing.`);
    a.who = c.allow ? Object.keys(roles).filter((r) => r === c.role || before.includes(r)) : before.filter((r) => r !== c.role);
    if (!a.who.length) throw new ChangeError("Then nobody could do it.");
    if (!c.allow && a.only?.[c.role]) throw new ChangeError(`This action has a condition for ${who.toLowerCase()}s. Take both out in the file.`);
    at = P.line(["actions", c.action, "who"]); edit = swap(list(before), list(a.who)); title = `${c.allow ? "Let" : "Stop"} ${lower(who)}s ${c.allow ? "" : "from: "}${lower(a.label)}`.replace("from: ", "from this: ");
  } else if (c?.kind === "see") {
    if (!["measures", "splits"].includes(c.what) || !has(data[c.what], c.group) || !SHOW.includes(c.show)) throw new ChangeError("There is no such group of numbers.");
    const g = data[c.what][c.group], who = role(), word = { shown: "see", area_totals: "see, as area totals only,", never: "no longer see" }[c.show];
    if (roles[c.role].version === "none") throw new ChangeError(`${who}s see no campaign numbers at all.`);
    title = `${c.show === "never" ? `${who}s` : `Let ${lower(who)}s`} ${word} "${g.label}"`;
    if (roles[c.role].version === "partner") {
      if (c.what === "splits" && c.show === "area_totals") throw new ChangeError("A split is shown or hidden, nothing between.");
      if (g.partners === c.show) throw new ChangeError("The policy already says that.");
      at = P.line([c.what, c.group, "partners"]); edit = swap(`partners: ${g.partners}`, `partners: ${c.show}`); g.partners = c.show;
    } else {
      if (c.show === "area_totals") throw new ChangeError("Area totals only is for partners.");
      const h = roles[c.role].hidden, next = c.show === "never" ? [...h, c.group] : h.filter((x) => x !== c.group); if (isDeepStrictEqual(h, next) || h.includes(c.group) === (c.show === "never")) throw new ChangeError("The policy already says that.");
      if (h.includes(c.group) && has(data.columns, c.group)) title += " (rows in the data too)";
      at = P.line(["roles", c.role, "hidden"]); edit = swap(`hidden: ${list(h)}`, `hidden: ${list(next)}`); roles[c.role].hidden = next;
    }
  } else if (c?.kind === "answer") {
    if (!has(data.open_questions, c.question)) throw new ChangeError("There is no such question.");
    const q = data.open_questions[c.question], ok = [q.now, q.looser, ...Object.values(data.tenants).flatMap((t) => has(t.differences, c.question) ? [t.differences[c.question]] : [])];
    if (!has(data.tenants, c.tenant)) throw new ChangeError("Say for which tenant.");
    if (!ok.includes(c.value)) throw new ChangeError("That isn't one of the answers.");
    const d = data.tenants[c.tenant].differences, old = `differences: ${flow(d)}`; if (setting(P, c.tenant, c.question).value === c.value) throw new ChangeError("The policy already says that.");
    if (q.now === c.value) delete d[c.question]; else d[c.question] = c.value;
    shared = false; at = P.line(["tenants", c.tenant, "differences"]); edit = swap(old, `differences: ${flow(d)}`); title = `${data.tenants[c.tenant].label}: "${q.ask}" becomes "${answerText(c.question, c.value)}"`;
  } else throw new ChangeError("That kind of change can't be made here.");
  const before = lines[at - 1]; lines[at - 1] = edit(before);
  let next; try { next = parsePolicy(lines.join("\n")); } catch (e) { if (e instanceof PolicyError) throw new ChangeError(`The policy wouldn't be valid: ${e.problems[0]}`); throw e; }
  if (!isDeepStrictEqual(next.data, data)) throw new ChangeError("The edited line would say something else than you chose, so it was not made.");
  return { P: next, title, shared, line: at, before: before.trim(), after: lines[at - 1].trim() };
}
const flow = (d) => Object.keys(d).length ? `{ ${Object.entries(d).map(([k, v]) => `${k}: ${v}`).join(", ")} }` : "{}";
const ANSWERS = { false: "No", true: "Yes", ward: "Their ward", lga: "The whole district", stop: "It stops", pass_to_next_person_up: "The next person up takes over", forever: "Kept for good" };
const SPECIAL = { one_role_and_one_area: { true: "No, one role and one place", false: "Yes" }, access_ends_with_campaign: { true: "It ends on the last day", false: "It stays open" }, partner_smallest_count: { 10: "Under 10", 5: "Under 5" }, district_may_send_to_partners: { false: "Only through the state", true: "Yes, directly" }, audit_kept_days: { 365: "One year" } };
export const answerText = (q, v) => SPECIAL[q]?.[v] ?? ANSWERS[v] ?? String(v);

const DEPTH = ["nothing", "ward", "lga", "state", "all"];
/** What each role gains and loses. Anything that can't be proved narrower counts as wider. */
export function compareRules(A, B) {
  const gains = [], losses = [];
  for (const t of Object.keys(B.data.tenants)) {
    for (const role of Object.keys(B.data.roles)) {
      const a = roleRules(A, t, role), b = roleRules(B, t, role), add = (more, text, group) => (more ? gains : losses).push({ tenant: t, role, text, group });
      for (const k of Object.keys(b.actions)) if (a.actions[k].ok !== b.actions[k].ok) add(b.actions[k].ok, B.data.actions[k].label, "action");
      for (const kind of ["measures", "splits"]) { const seen = new Set(); for (const [k, x] of Object.entries(b[kind])) { const o = a[kind][k].how; if (o !== x.how && !seen.has(x.group + o + x.how)) { seen.add(x.group + o + x.how); add(SHOW.indexOf(x.how) > SHOW.indexOf(o), `${B.data[kind][x.group].label}: ${words(o)} → ${words(x.how)}`, kind); } } }
      if (a.covers !== b.covers) add(DEPTH.indexOf(b.covers) > DEPTH.indexOf(a.covers), `Covers ${b.covers === "all" ? "every state" : b.covers === "lga" ? "a whole district" : `a ${b.covers}`}`, "places");
      if (a.hidesWholeCampaignText !== b.hidesWholeCampaignText) add(!b.hidesWholeCampaignText, "Notes that quote the whole campaign's average", "splits");
      if (a.smallCounts?.under !== b.smallCounts?.under) add((b.smallCounts?.under ?? 0) < (a.smallCounts?.under ?? 0), `Counts of ${b.smallCounts?.under} and more are shown`, "measures");
    }
    for (const q of Object.keys(B.data.open_questions)) { const o = setting(A, t, q).value, n = setting(B, t, q).value; if (o !== n && ["one_role_and_one_area", "when_an_owner_leaves", "audit_kept_days", "access_ends_with_campaign"].includes(q)) (n === B.data.open_questions[q].looser ? gains : losses).push({ tenant: t, role: null, text: `${B.data.open_questions[q].ask} ${answerText(q, n)}`, group: "answer" }); }
  }
  return { gains, losses, wider: gains.length > 0 || !losses.length };
}
export const words = (how) => ({ shown: "shown", area_totals: "area totals only", never: "hidden" })[how];

/** What would change in each tool, worked out from the two policies. It asks no tool, so it takes a moment and changes nothing. */
export function effects(A, B, { people, tables, partnerA, partnerB }) {
  const sup = (P, partner) => compileSuperset(P, { people, tables, engine: "duckdb", databaseName: () => "hcm_campaign_data", partner }).objects;
  const ch = (P, partner) => compileClickhouse(P, { people, tables, keepers: [], database: "campaign", partner: { id: hash(JSON.stringify(partner)).slice(0, 16), rows: Object.values(partner).flat() } }).objects;
  const store = (P) => Object.entries(compileStorage(P, people).people).map(([k, x]) => ({ id: k, kind: "file", plain: `Files of ${x.who}`, value: JSON.stringify(x.policy) }));
  const rights = (P) => Object.entries(compileShare(P)).flatMap(([t, x]) => Object.entries(x.roles).map(([r, y]) => ({ id: `${t}${r}`, tenant: t, kind: "right", plain: `Rights of ${P.data.roles[r].label.toLowerCase()}s (${t})`, value: JSON.stringify([y, x.settings]) })));
  const lens = (P) => Object.keys(P.data.tenants).flatMap((t) => Object.keys(P.data.roles).map((r) => { const x = roleRules(P, t, r); return { id: `${t}${r}`, tenant: t, kind: "rule", plain: `Measures and splits for ${P.data.roles[r].label.toLowerCase()}s (${t})`, value: JSON.stringify([x.covers, x.version, Object.entries(x.measures).map(([k, v]) => k + v.how), Object.entries(x.splits).map(([k, v]) => k + v.how), x.smallCounts?.under]) }; }));
  const names = (P) => Object.keys(P.data.tenants).flatMap((t) => Object.keys(P.data.roles).map((r) => ({ id: `${t}${r}`, tenant: t, kind: "role", plain: r, value: r })));
  const out = { keycloak: [names(A), names(B)], clickhouse: [ch(A, partnerA), ch(B, partnerB)], superset: [sup(A, partnerA), sup(B, partnerB)], lenspack: [lens(A), lens(B)], storage: [store(A), store(B)], share: [rights(A), rights(B)] };
  return Object.fromEntries(Object.entries(out).map(([k, [a, b]]) => [k, diff(b, a).map((c) => ({ do: c.do, tenant: c.tenant ?? null, plain: c.plain }))]));
}
/** People whose access changes, with what they gain and lose. */
export const peopleHit = (A, B, people, cmp) => people.map((p) => { const a = resolve(A, claimsOf(p, p.tenant)), b = resolve(B, claimsOf(p, p.tenant)), of = (l) => l.filter((x) => x.tenant === p.tenant && (x.role === (b.role ?? a.role))).map((x) => x.text); return { p, before: a, after: b, gains: of(cmp.gains), losses: of(cmp.losses) }; }).filter((x) => x.gains.length || x.losses.length || x.before.ok !== x.after.ok);
