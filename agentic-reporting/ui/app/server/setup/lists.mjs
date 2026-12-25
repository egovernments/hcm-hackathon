// The list of report types, and one type with the person's own setup of it.
import { lastDayOf, lastDays, No, ownDates, roundsOf } from "./dates.mjs";
import { placeFor } from "./places.mjs";
import { notADraft, unplanned } from "./plans.mjs";
import { editorOf, outside, rights, share } from "./base.mjs";
import { onDates, seesLess } from "../../../../services/share/said.mjs";

// ---- what a schedule says, in the list's few words
const ROLE = { national: "National programme managers", state: "State programme managers", district: "District data officers", supervisor: "Field supervisors", partner: "Partners", analyst: "Data analysts" };
const named = (l) => l.replace(/^([^,]+), (.+)$/, "$1 ($2)"); // "Field supervisor (Belepim, Triavizu ward)": these stand in lists
const toWords = (to, me) => to.map((x) => (x.key === me.id ? "You" : x.key.startsWith("role:") ? ROLE[x.key.slice(5)] ?? x.label : named(x.label)));
export const sendOf = (s, me, report) => ({ id: s.id, name: s.name, reportId: s.report.id, audience: report?.audience ?? "internal", campaign: report?.campaign, when: s.when, plain: s.plain, active: s.active, channel: s.channel, format: s.format, formats: s.formats, finished: !!s.finished, status: s.status ?? null,
  to: s.to.map((x) => x.key), toWords: toWords(s.to, me), next: s.nextRunAt, startNote: s.startNote ?? null, last: s.lastRun && { at: s.lastRun.finishedAt ?? s.lastRun.startedAt, test: s.lastRun.trigger !== "schedule", status: s.lastRun.status, why: s.lastRun.reason ?? null } });
export async function mine(req, me) {
  const [{ reports }, { schedules }] = await Promise.all([share(req, "/reports"), share(req, "/schedules")]), by = new Map(reports.map((r) => [r.id, r]));
  return { reports, sends: schedules.map((s) => ({ ...sendOf(s, me, by.get(s.report.id)), type: by.get(s.report.id)?.fromTemplate ?? null })) };
}

/** A ready-made type has the same address for everyone, though each tenant has its own copy with its own id. */
export const nameOf = (t) => (t.catalogueKey ? `t_${t.catalogueKey}` : t.id);
/** The standard types, the person's own, and those a colleague offers. Drafts that wait for approval stay with their author. */
export const typesFor = async (req) => (await share(req, "/templates")).templates.filter((t) => t.status === "official" || t.right === "own" || t.status === "unofficial");
/** How many days one report of this kind usually covers. 0: what the type itself says. */
const USUAL = { daily: 1, "end of cycle": 0, after: 0 };

export async function types(req) {
  const [{ me }, templates, o] = await Promise.all([share(req, "/me"), typesFor(req), share(req, "/options")]), { reports, sends } = await mine(req, me), can = rights(me);
  return { me: small(me), can, drafts: can.may ? unplanned(reports, sends, new Set(templates.map((t) => t.id))) : [], nets: o.campaigns.find((c) => c.type === "ITN")?.id ?? null, types: templates.map((t) => ({ id: nameOf(t), title: t.title, answers: onDates(t.answers ?? t.subtitle), by: t.status === "official" ? null : t.right === "own" ? "you" : named(t.owner.label), for: t.for ?? [], when: t.when, campaignTypes: t.campaignTypes ?? [], waiting: t.waitingForData ?? [], sends: sends.filter((s) => s.type === t.id) })) };
}
export const small = (me) => ({ id: me.id, role: me.role, label: me.label, area: me.area });

// ---- one report type, with this person's own setup of it when there is one
export const filled = (c, me) => ({ campaign: c, area: me.area?.code === "*" ? "" : me.area?.code ?? "", period: "all" });
/** A report that comes from no type: started empty, by the chat, from a document, or shared by a colleague. The page brings what is in it; sending works as for any other. */
const OWN = { id: "", title: "", answers: "", version: 0, campaignTypes: [], catalogueKey: "" };
export async function setup(req, q) {
  const asked = q.get("type") ?? "", [{ me }, o, templates] = await Promise.all([share(req, "/me"), share(req, "/options"), typesFor(req)]), can = rights(me), aud = can.partnerOnly ? "partner" : "internal";
  // By its number: the report editor knows a report, not the type it was made from.
  if (q.get("report") && !asked && !q.has("loose")) { const { reports } = await share(req, "/reports"), r = reports.find((x) => x.id === q.get("report")), of = r?.right === "own" && templates.find((x) => x.id === r.fromTemplate); if (r && !of) return setup(req, new URLSearchParams({ loose: "1", campaign: r.campaign, report: r.id })); if (!of) throw new No(404, "NOT_FOUND", "This report can't be set up here. It may have been deleted, or somebody else made it."); return setup(req, new URLSearchParams({ type: nameOf(of), campaign: r.campaign, report: r.id })); }
  const loose = q.has("loose"), t = loose ? OWN : templates.find((x) => nameOf(x) === asked); if (!t) throw new No(404, "NOT_FOUND", "There is no such report type for you."); const id = t.id, given = loose ? q.get("report") : null, forPartners = t.audience === "partner"; // "Partner summary": its copies are partner reports, whoever sets them up
  const fits = o.campaigns.filter((c) => !t.campaignTypes?.length || t.campaignTypes.includes(c.type));
  const { reports, sends } = await mine(req, me), here = sends.filter((s) => (loose ? s.reportId === given : s.type === id));
  const c = fits.find((x) => x.id === q.get("campaign") || x.label === q.get("campaign")) ?? fits.find((x) => here.some((s) => s.campaign === x.id)) ?? fits.find((x) => x.type === "SMC") ?? fits[0];
  if (!c) throw new No(422, "NO_CAMPAIGN", "None of your campaigns can use this report type.");
  const title = loose ? "" : `${t.title}, ${me.area?.code === "*" ? "all areas" : me.area?.label}`;
  // Their own copy: the one that is being sent, or else the one an earlier test left behind.
  const partner = can.partnerOnly ? [] : here.filter((s) => s.audience === "partner" && s.campaign === c.id && (!forPartners || s.to.includes("role:partner")));
  const own = reports.filter((r) => r.fromTemplate === id && r.right === "own" && r.campaign === c.id && r.audience === (forPartners ? "partner" : aud) && !partner.some((s) => s.reportId === r.id)).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  const wanted = q.get("report"), copy = loose ? reports.find((r) => r.id === given) : wanted ? own.find((r) => r.id === wanted) : own.find((r) => here.some((s) => s.reportId === r.id)) ?? own.find((r) => r.title === title) ?? own.find((r) => r.titleWas === title);
  if (wanted && !copy) throw new No(404, "NOT_FOUND", "This report can't be set up here. It may have been deleted, or somebody else made it.");
  const made = copy ? await share(req, `/reports/${copy.id}`) : loose ? { spec: null } : await share(req, `/templates/${id}/use`, { method: "POST", body: { values: filled(c.id, me), title } });
  const internal = here.filter((s) => copy && s.reportId === copy.id);
  const theirs = partner[0] && (await share(req, `/reports/${partner[0].reportId}`)).report.spec;
  let groups = [], names = []; const away = (code) => seesLess(me.area?.code, code);
  if (can.may && can.others) {
    const x = await share(req, `/people?audience=${aud}&for=schedule`);
    groups = x.groups.filter((g) => g.key !== "role:partner").map((g) => ({ key: g.key, label: ROLE[g.key.slice(5)] ?? g.label, people: g.people.length, away: g.people.some((id) => away(x.people.find((p) => p.id === id)?.area?.code)) }));
    names = x.people.filter((p) => p.role !== "partner").map((p) => ({ key: p.id, label: p.line ?? named(p.label), ...(p.name && { person: true }), away: away(p.area?.code) })); // a colleague's name is only shown here, to choose; what is saved is the id
  }
  return { type: { id: asked, real: id, title: t.title, answers: onDates(t.answers ?? t.subtitle), waiting: t.waitingForData ?? [], own: t.right === "own" && t.status === "unofficial", version: t.version, offered: t.access?.level === "everyone", usual: can.partnerOnly || forPartners ? 0 : USUAL[t.when] ?? 0, cycle: t.when === "end of cycle" }, me: small(me), can, campaign: c.id, campaigns: (loose ? [c] : fits).map((x) => ({ id: x.id, label: x.label })), ended: c.ended, timezone: c.timezone,
    lastDays: process.env.SCHEDULES === "off" ? [] : lastDays(c), lastDay: lastDayOf(c.id), ownDates: copy && !can.partnerOnly && !forPartners ? ownDates(made.report.spec, lastDayOf(c.id)) : null, rounds: can.partnerOnly || forPartners ? [] : roundsOf(c.id).map((p) => ({ name: p.cycle, from: p.from, to: p.to })), madeUpDays: c.cycles.filter((x) => x.madeUp), spec: made.report?.spec ?? made.spec, changedTexts: made.report?.changedTexts ?? [], title, saved: copy && copy.right !== "view" ? { id: copy.id, version: made.report.version } : null, editor: copy && can.may && !can.partnerOnly && !forPartners ? editorOf(copy.id) : null, draft: !!copy && !loose && can.may && !notADraft(copy, sends), sends: internal, partnerSends: partner, yes: [...(theirs?.titlesForPartners ?? []), ...(theirs?.titleForPartners ? [theirs.title] : [])],
    place: made.report || made.spec ? placeFor(made.report?.spec ?? made.spec, me) : null, groups, names, channels: o.channels, sending: o.sending ?? null, editText: can.may && process.env.EDIT_TEXT !== "off" && !!o.texts?.notes, asOf: o.dataAsOf, testInbox: outside() ? null : o.testInbox };
}
