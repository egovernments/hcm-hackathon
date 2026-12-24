// Setting up reports without seeing a figure (policy: actions > setup_without_figures), for the access administrator.
// Everything here comes from the catalogue, the data pack's definitions and the policy. Nothing asks the data service, the reports app or the chat, and
// "XX.X%" is written here: there is no figure that a browser would have to hide. Leave this file and its two lines in server.mjs out, and the role is turned away as before.
import { loadPolicy, resolve, claimsOf } from "../../../../platform/access/lib/policy.mjs";
import { setupRights } from "../../../../platform/access/lib/setup.mjs";
import { explain, thePack } from "./explain.mjs";
const X = { percent: "XX.X%" }, NUMBER = "X,XXX", KIND = { kpi: "figure", table: "table", bar: "bars", line: "line", map: "map", text: "text" };
const PLURAL = { national: "National programme managers", state: "State programme managers", district: "District data officers", supervisor: "Field supervisors", analyst: "Data analysts" };
const PATHS = ["/api/people", "/api/types", "/api/setup", "/api/outline", "/api/explain", "/api/save", "/api/once", "/api/pause"];

/** Is this such a person? Read from the policy for each request, so that a right taken away is gone at once. */
export function quietRights(req, { tenant, demo }) {
  let P; try { P = loadPolicy(); } catch { return null; } // then nobody gets in here, and the ordinary way says why
  const claims = req.person ? claimsOf(req.person) : demo && req.headers["x-demo-role"] === "admin" ? { tenant, realm_access: { roles: ["admin"] } } : null; if (!claims) return null;
  const who = resolve(P, claims), r = setupRights(P, who); return r.ok ? { ...r, who, tenant: who.tenant, id: req.person ? `${req.person.tenant}:${req.person.sub}` : "admin", label: P.data.roles[who.role].label } : null;
}
export const isOpen = (p) => PATHS.includes(p);

const typeOf = (campaign) => (/net/i.test(campaign) ? "ITN" : "SMC");
/** A ready report type for one campaign, exactly as the catalogue has it. Never from what a browser sends. */
export function specOf(cat, key, campaign) {
  const r = cat.reports.find((x) => `t_${x.key}` === key); if (!r) return null; const t = typeOf(campaign);
  return { title: r.title, subtitle: r.answers, campaign, audience: "internal", filters: [{ dimension: "campaign", op: "eq", value: campaign }], quiet: { type: key, campaign }, sections: r.sections.filter((s) => s.availability === "now" && (!s.campaignTypes || s.campaignTypes.includes(t))).map((s, i) => ({ id: `s${i + 1}`, title: s.title, show: s.show, query: s.query, note: s.note, overRange: s.overRange })) };
}
/** The report's shape: titles, columns and what kind of number stands where. */
export function outline(spec, cat, P = thePack()) {
  const m = (k) => P.measures.get(k), name = (k) => m(k)?.label ?? cat.measures.find((x) => x.key === k)?.label ?? k, dim = (k) => (P.dimensions.get(k)?.label ?? k ?? "").replace("LGA or district", "District"), x = (k) => X[m(k)?.format] ?? NUMBER;
  return spec.sections.map((s) => { const q = s.query ?? {}, all = [q.measure, ...(q.measures ?? [])].filter((k, i, l) => k && l.indexOf(k) === i);
    const cols = q.kind === "rows" ? (q.columns ?? []).map((c) => [dim(c), "…"]) : [[dim(q.dimension) || "Day", "…"], ...all.map((k) => [name(k), x(k)])];
    return { id: s.id, title: s.title, kind: KIND[s.show] ?? "text", ...(s.show === "kpi" && { value: x(q.measure) }), ...(s.show === "table" && { head: cols.map((c) => c[0]), cells: cols.map((c) => c[1]) }), ...(["bar", "line", "map"].includes(s.show) && { about: s.show === "map" ? `One dot for each ${dim(q.label).toLowerCase()}, coloured by “${dim(q.color)}”` : `${name(q.measure)}, by ${(dim(q.dimension) || q.grain || "day").toLowerCase()}`, value: x(q.measure) }), ...(s.show === "text" && { about: "Words written by people" }) }; });
}
export const parts = (spec, cat) => spec.sections.map((s) => explain(s, { cat, spec, answer: null }));

/** One plan as the page shows it. The outcome is one word, the same for everybody, 45 minutes after the time: no reason, no number of people. */
const sendOf = (s) => ({ id: s.id, name: s.report.title, reportId: "", type: `t_${s.report.key}`, audience: "internal", campaign: s.campaign.id, when: s.when, plain: s.plain, active: s.active, channel: "email", format: s.formats[0], formats: s.formats, finished: !!s.finished, status: s.status,
  to: s.to.map((x) => `role:${x.role}`), toWords: s.to.map((x) => PLURAL[x.role] ?? x.label), next: s.active ? s.nextRunAt ?? null : null, startNote: null, last: s.lastRun ? { at: s.lastRun.plannedFor, test: false, status: s.lastRun.status, why: null } : null });
/** @param store the sharing service's part for this role: { options, list, put }. It keeps the plans; readers get their own figures, with their own rights. */
export function quiet({ No, catalogue, store }) {
  const none = () => new No(404, "NOT_FOUND", "There is no such report type for you.");
  const spec = (r, b) => { const campaign = r.campaigns.find((c) => c === b?.campaign); if (!campaign) throw new No(422, "NO_CAMPAIGN", "Choose one of your campaigns."); const s = specOf(catalogue(), b.type, campaign); if (!s) throw none(); return s; };
  const can = (r, on) => ({ may: true, others: true, partners: false, files: { pdf: true, docx: true, xlsx: true }, partnerOnly: false, newType: false, offer: false, whyOffer: null, why: "", whyOthers: null, whyPartners: "not without seeing what they would get", limits: ["You set reports up without seeing figures. Each reader gets their own.", ...(on ? [] : ["Sending isn't connected here yet, so nothing can be scheduled."])] });
  const put = async (req, r, b) => {
    const s = spec(r, b.spec?.quiet), to = [...new Set(b.to ?? [])], ok = r.sendTo.map((x) => `role:${x.role}`), w = b.when ?? {}; if (!to.length) throw new No(422, "NOBODY", "Choose at least one role to send it to.");
    if (b.partner || to.some((k) => !ok.includes(k))) throw new No(403, "TEAM_ONLY", "You can send to roles of the campaign team only."); if (!w.type || w.type === "condition" || (w.type === "once" && !w.date)) throw new No(422, "WHEN", "Choose a day on which it is sent.");
    const { type, time, weekday, monthDay, endsOn, date } = w, formats = [...new Set(b.formats?.length ? b.formats : ["pdf"])].filter((f) => ["link", "pdf", "docx", "xlsx"].includes(f));
    return sendOf(await store.put(req, type === "once" ? null : b.scheduleId, { ...(type !== "once" && b.scheduleId ? {} : { report: s.quiet.type.slice(2), campaign: s.campaign }), to: to.map((k) => k.slice(5)), formats, active: true, when: JSON.parse(JSON.stringify({ type, time, weekday, monthDay, endsOn, date })) }));
  };
  const plans = async (req) => (await store.list(req))?.map(sendOf) ?? null;
  const me = (r) => ({ id: r.id, role: "admin", label: r.label, area: { code: "", label: "" } });
  return {
    async "GET /api/types"(req, r) { const s = await plans(req), cat = catalogue(); return { me: me(r), can: can(r, !!s), quiet: true, nets: r.campaigns.find((c) => typeOf(c) === "ITN") ?? null,
      types: cat.reports.filter((x) => x.sections.some((y) => y.availability === "now")).map((x) => ({ id: `t_${x.key}`, title: x.title, answers: x.answers, by: null, for: x.for ?? [], when: x.when, campaignTypes: x.campaignTypes ?? [], waiting: x.sections.filter((y) => y.availability !== "now").map((y) => y.title), sends: (s ?? []).filter((y) => y.type === `t_${x.key}`) })) }; },
    async "GET /api/setup"(req, r, _b, q) {
      const type = q.get("type"), cat = catalogue(), t = cat.reports.find((x) => `t_${x.key}` === type); if (!t) throw none();
      const o = await store.options(req), l = (await plans(req)) ?? [], fits = r.campaigns.filter((c) => !t.campaignTypes?.length || t.campaignTypes.includes(typeOf(c))), here = l.filter((s) => s.type === type), campaign = fits.find((c) => c === q.get("campaign")) ?? fits.find((c) => here.some((s) => s.campaign === c)) ?? fits.find((c) => typeOf(c) === "SMC") ?? fits[0]; if (!campaign) throw new No(422, "NO_CAMPAIGN", "None of your campaigns can use this report type.");
      const c = o?.campaigns.find((x) => x.id === campaign), days = []; if (c?.endsOn) for (let d = new Date(Date.now() + 864e5); d.toISOString().slice(0, 10) <= c.endsOn && days.length < 200; d = new Date(+d + 864e5)) days.unshift(d.toISOString().slice(0, 10));
      return { type: { id: type, real: type, title: t.title, answers: t.answers, waiting: t.sections.filter((s) => s.availability !== "now").map((s) => s.title), own: false, version: 1, offered: false, usual: 0, cycle: false }, me: me(r), can: can(r, !!o), quiet: true, closed: !o, campaign, campaigns: fits.map((x) => ({ id: x, label: x })), timezone: c?.timezone ?? "", lastDays: days, lastDay: null, rounds: [], yes: [], madeUpDays: [], spec: specOf(cat, type, campaign), changedTexts: [], editText: false, title: t.title, saved: null, sends: here.filter((s) => s.campaign === campaign), partnerSends: [],
        groups: r.sendTo.map((x) => ({ key: `role:${x.role}`, label: PLURAL[x.role] ?? x.label, people: null, away: false })), names: [], channels: [{ key: "email", label: "Email", connected: true, formats: ["link", "pdf", "docx", "xlsx"], notice: "" }], sending: o && { together: ["pdf", "docx", "xlsx"], once: o.when.includes("once") }, asOf: "", testInbox: null };
    },
    "POST /api/outline": (_req, r, b) => ({ parts: outline(spec(r, b.spec?.quiet), catalogue()) }),
    "POST /api/explain": (_req, r, b) => ({ parts: parts(spec(r, b.spec?.quiet), catalogue()) }),
    "POST /api/save": async (req, r, b) => ({ saved: null, sends: [await put(req, r, b)], leftOut: [] }),
    async "POST /api/once"(req, r, b) { if (b.when?.type !== "once") throw new No(422, "WHEN", "Choose a day on which it is sent."); const s = await put(req, r, b); return { saved: null, planned: s.next ?? s.when.date, again: false, sent: 0, of: 0, links: 0, why: [] }; },
    async "POST /api/pause"(req, _r, b) { const out = []; for (const id of b.ids ?? []) out.push(sendOf(await store.put(req, id, { active: !!b.active }))); return { sends: out }; },
  };
}
