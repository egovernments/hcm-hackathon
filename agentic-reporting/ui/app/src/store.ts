import { ask } from "./net";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { clone, forAudience, tidy, uid, written } from "./lib";
import { inDates, opening, setDates } from "./dates";
import { mine, saveMine } from "./mine.ts";
import { freeTitle } from "./report/keep.ts";
import { credentials, may, person } from "./access.ts";
import type { Pack, Report, Section, Spec } from "./types";

/* ---------- people (a simulation) and services ---------- */
export type Role = { key: string; label: string; plain?: string };
export const FALLBACK_ROLES: Role[] = [["national", "National"], ["state", "State"], ["district", "District"], ["supervisor", "Supervisor"], ["partner", "Partner"], ["analyst", "Analyst"]].map(([key, label]) => ({ key, label }));
export type Me = { id: string; role: string; label: string; area?: { code: string; label: string }; can: Record<string, boolean>; /** The kinds of file this person may make. */ files?: string[]; limits?: { sql?: boolean } };
export type App = {
  role: string; setRole: (r: string) => void; roles: Role[]; me: Me | null; share: boolean; formats: Format[] | null; checked: boolean; theme: string; setTheme: (t: string) => void; toast: (m: string) => void; recheck: () => void;
};
export type Format = { key: string; label: string; ok: boolean; why?: string };
export const AppCtx = createContext<App>(null as unknown as App);
export const useApp = () => useContext(AppCtx);

const FMT: Record<string, string> = { pdf: "PDF", xlsx: "Excel", docx: "Word", pptx: "PowerPoint", csv: "CSV", superset: "Superset dashboard" };
export function readFormats(x: any): Format[] | null {
  const list = Array.isArray(x) ? x : x?.formats; if (!list) return null;
  const items = Array.isArray(list) ? list : Object.entries(list).map(([key, v]: any) => typeof v === "object" ? { key, ...v } : { key, ok: v });
  return items.map((f: any) => typeof f === "string" ? { key: f, label: FMT[f] ?? f, ok: true } : { key: f.key ?? f.format ?? f.id, label: FMT[f.key ?? f.format ?? f.id] ?? f.label ?? f.key, ok: (f.available ?? f.ok ?? f.works ?? true) !== false, why: f.why ?? f.reason ?? f.note });
}

export class ShareError extends Error { constructor(message: string, public code: string, public status: number, /** Typed numbers it wants a yes to: the exact texts. */ public texts?: { at: string; text: string }[]) { super(message); } }
export async function share<T = any>(role: string, path: string, method = "GET", body?: unknown): Promise<T> {
  const r = await (method === "GET" || path === "/scope" || path === "/preview" ? ask : fetch)("/share" + path, { method, headers: { ...credentials(), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ShareError(j.error?.message ?? (typeof j.error === "string" ? j.error : "That did not work."), j.error?.code ?? "", r.status, j.error?.texts);
  return j;
}

/* ---------- saved reports: the sharing service when it runs, else this browser ---------- */
export type Version = { n: number; at: string; note: string; spec: Spec };
export type Saved = { id: string; title: string; template: boolean; version: number; updatedAt: string; spec: Spec; versions: Version[]; where: "browser" | "service"; owner?: string; /** Who shared it, by name. Only for the page: never kept. */ by?: string; right?: string; status?: string; catalogueKey?: string; /** The template it was made from, if any. */ fromTemplate?: string; /** Somebody saved the report in between: theirs is unchanged, and this is a report of its own. */ beside?: boolean };
/** Which saved report a draft changes, and from which version. */
export const draftOf = (s: Saved | null) => (s ? { id: s.id, version: s.version } : null);
const kept = mine<Saved[]>("saved", []);
const readLocal = (): Saved[] => clone(kept.peek());
const writeLocal = (x: Saved[]) => saveMine(kept, x, true);

const fromService = (r: any, template: boolean): Saved => ({ id: r.id, title: r.title ?? r.spec?.title, template, version: r.version ?? 1, updatedAt: r.updatedAt, spec: tidy(r.spec), versions: [], where: "service", owner: r.owner?.label, ...(r.sharedBy?.line && { by: r.sharedBy.line }), right: r.right, status: r.status, catalogueKey: r.catalogueKey, ...(r.fromTemplate && { fromTemplate: r.fromTemplate }) });
export async function listSaved(app: App): Promise<Saved[]> {
  const local = readLocal(); if (!app.share) return local;
  const get = async (kind: "reports" | "templates") => {
    const d = await share(app.role, `/${kind}?mine=1`).catch(() => ({}));
    const rows = (d[kind] ?? []).filter((r: any) => r.right === "own" || r.right === "edit").slice(0, 24);
    return (await Promise.all(rows.map((r: any) => openSaved(app, r.id, kind === "templates").catch(() => null)))).filter((x): x is Saved => !!x?.spec);
  };
  const [a, b] = await Promise.all([get("reports"), get("templates")]);
  return [...a, ...b, ...local].sort((x, y) => (y.updatedAt ?? "").localeCompare(x.updatedAt ?? ""));
}
export async function openSaved(app: App, id: string, template = false): Promise<Saved | null> {
  const l = readLocal().find((x) => x.id === id); if (l) return l;
  if (!app.share) return null;
  const k = template ? "template" : "report", d = await share(app.role, `/${k}s/${id}`);
  return fromService({ ...d[k], spec: d[k]?.spec ?? d.spec }, template);
}
export async function save(app: App, spec: Spec, note: string, opt: { id?: string; version?: number; template?: boolean; /** Typed titles the author said partners may see. */ titles?: string[]; /** Texts with a typed number the author said everyone may see. */ typedOk?: string[]; /** Who the saved version was made for. */ was?: Spec["audience"]; /** Parts the sharing service keeps from partners. */ gone?: string[] }): Promise<Saved> {
  // Sharing takes a partner version only without the parts partners never get. That is a copy of its own: a report saved with those parts keeps them.
  if (spec.audience === "partner" && !opt.template) { const p = forAudience(spec), sections = p.sections.filter((s) => !opt.gone?.includes(s.id)); if (sections.length < spec.sections.length || p.droppedCols.size) { spec = { ...spec, sections }; if (opt.was !== "partner") opt = { ...opt, id: undefined, version: undefined }; } }
  const out: Spec = clone(spec), local = readLocal(), at = local.findIndex((x) => x.id === opt.id);
  if (app.share && at < 0) {
    const k = opt.template ? "template" : "report";
    const body: any = opt.template ? { spec: out, note, blanks: [{ key: "area", label: "Which area?", required: false }, { key: "period", label: "Which dates?", required: false }], requiresApproval: true } : { spec: out, note, ...(opt.titles ? { titlesForPartners: opt.titles } : {}), ...(opt.typedOk?.length ? { typedOk: opt.typedOk } : {}) };
    const anew = (b = body) => share(app.role, `/${k}s`, "POST", b) as Promise<any>; let beside = false;
    const d = opt.id ? await share(app.role, `/${k}s/${opt.id}`, "PUT", { ...body, baseVersion: opt.version }).catch((e): any => { if (e.code !== "CHANGED_SINCE") throw e; beside = true; return anew({ ...body, spec: { ...out, title: freeTitle(out.title, [out.title]) } }); }) : await anew();
    return { ...fromService({ ...d[k], spec: d[k]?.spec ?? out }, !!opt.template), ...(beside as boolean ? { beside } : {}) };
  }
  const now = new Date().toISOString(), prev = at >= 0 ? local[at] : null, id = prev?.id ?? "local-" + uid();
  out.id = id; out.createdBy ||= app.role; out.createdAt ||= now;
  const n = (prev?.version ?? 0) + 1;
  const s: Saved = { id, title: out.title, template: opt.template ?? prev?.template ?? false, version: n, updatedAt: now, spec: out, where: "browser", versions: [{ n, at: now, note, spec: out }, ...(prev?.versions ?? [])].slice(0, 20) };
  if (at >= 0) local[at] = s; else local.unshift(s);
  await writeLocal(local); return s;
}
/** The versions this person may open, and what the sharing service says about the list: partners get only theirs, so a number can be skipped. */
export async function versionsOf(app: App, s: Saved): Promise<{ list: { n: number; at: string; note: string; spec?: Spec }[]; note: string }> {
  if (s.where === "browser") return { list: readLocal().find((x) => x.id === s.id)?.versions ?? [], note: "" };
  const d = await share(app.role, `/${s.template ? "templates" : "reports"}/${s.id}/versions`);
  return { list: (d.versions ?? []).map((v: any) => ({ n: v.version ?? v.n, at: v.at ?? v.createdAt ?? v.savedAt, note: v.note ?? "" })), note: d.note ?? "" };
}
export async function versionSpec(app: App, s: Saved, v: { n: number; spec?: Spec }): Promise<Spec> {
  if (v.spec) return tidy(v.spec);
  const d = await share(app.role, `/${s.template ? "templates" : "reports"}/${s.id}/versions/${v.n}`); return tidy(d.version?.spec ?? d.spec);
}
export async function removeSaved(app: App, s: Saved) {
  if (s.where === "browser") await writeLocal(readLocal().filter((x) => x.id !== s.id));
  else await share(app.role, `/${s.template ? "templates" : "reports"}/${s.id}`, "DELETE");
}

/* Templates other people made: waiting for this person's decision, or approved for them to use. */
export async function teamTemplates(app: App): Promise<{ waiting: Saved[]; approved: Saved[] }> {
  if (!app.share) return { waiting: [], approved: [] };
  const l = ((await share(app.role, "/templates").catch(() => ({}))).templates ?? []).filter((t: any) => !t.catalogueKey && t.right !== "own" && t.owner?.id !== person.value.id);
  const open = async (x: any[]) => (await Promise.all(x.slice(0, 12).map((t) => openSaved(app, t.id, true).catch(() => null)))).filter((t): t is Saved => !!t?.spec);
  const [waiting, approved] = await Promise.all([open(app.me && may("template.approve") ? l.filter((t: any) => t.status === "pending") : []), open(l.filter((t: any) => t.status === "official"))]); return { waiting, approved };
}
export const submitTemplate = (app: App, id: string) => share(app.role, `/templates/${id}/submit`, "POST", {});
export const decideTemplate = (app: App, id: string, decision: "approve" | "request_changes", note = "") => share(app.role, `/templates/${id}/decision`, "POST", { decision, note });

/* ---------- making a report ---------- */
export const withCampaign = (pack: Pack, type?: string): Partial<Spec> => { const c = pack.campaigns.find((x) => !type || x.type === type) ?? pack.campaigns[0]; return c ? { campaign: c.name, filters: [{ dimension: "campaign", op: "eq", value: c.name }] } : {}; };
export const newSpec = (p: Partial<Spec> = {}): Spec => ({ id: "", title: "Untitled report", subtitle: "", campaign: "", audience: "internal", filters: [], sections: [], theme: "ministry", createdBy: "", createdAt: "", orientation: "portrait", ...p });
export const fits = (s: Section, type?: string) => !type || !s.types?.length || s.types.includes(type);
export const fromReport = (pack: Pack, r: Report, campaign?: string): Spec => {
  const ok = pack.campaigns.filter((c) => !r.campaignTypes.length || r.campaignTypes.includes(c.type)), camp = ok.find((c) => c.name === campaign) ?? ok[0];
  const mine = r.sections.filter((s) => fits(s, camp?.type)), text = (s: Section) => s.show === "text";
  const out = newSpec({
    title: r.title, subtitle: r.answers ?? "", basedOn: r.key, campaign: camp?.name ?? "", filters: camp ? [{ dimension: "campaign", op: "eq", value: camp.name }] : [],
    audience: r.for.length > 0 && r.for.every((f) => f === "partner") ? "partner" : "internal",
    orientation: mine.some((s) => s.show === "table" && (s.query.measures?.length ?? 0) > 8) ? "landscape" : "portrait",
    missing: mine.filter((s) => s.needs && !text(s)).map((s) => ({ title: s.title, needs: s.needs! })),
    sections: mine.filter((s) => !s.needs || text(s)).map((s) => { const { availability, ...x } = clone(s); return { ...x, id: uid() }; }),
  });
  return opening(pack, out);
};
/* Medicine and bed-net campaigns count different things. Changing campaign swaps each part made for the other
   type for its counterpart in the report it came from. */
export function toCampaign(pack: Pack, spec: Spec, c: { name: string; type: string } | null): { spec: Spec; swapped: number; dropped: number } {
  const filters = [...spec.filters.filter((f) => f.dimension !== "campaign"), ...(c ? [{ dimension: "campaign", op: "eq", value: c.name }] : [])];
  let swapped = 0, dropped = 0; if (!c) return { spec: { ...spec, campaign: "", filters }, swapped, dropped };
  const used = new Set<Section>();
  const sections = spec.sections.flatMap((s) => {
    if (fits(s, c.type)) return [s];
    const pool = (pack.reports.find((r) => r.key === s.report)?.sections ?? []).filter((x) => x.types?.length && x.types.includes(c.type) && !x.needs && !used.has(x) && !spec.sections.some((o) => o.title === x.title && fits(o, c.type)));
    const hit = pool.find((x) => x.title === s.title && x.show === s.show) ?? pool.find((x) => x.show === s.show);
    if (!hit) { dropped++; return []; }
    used.add(hit); swapped++; return [{ ...clone(hit), id: uid(), availability: undefined, from: s.from }];
  });
  const out = { ...spec, campaign: c.name, filters, sections };
  return { spec: c.name === spec.campaign ? inDates(pack, out) : spec.range && "last" in spec.range ? setDates(pack, out, spec.range) : opening(pack, out), swapped, dropped };
}
/* What other services get: the contract's shape, already cut down for partners. */
export function toContract(spec: Spec, sections: Section[]): Spec { return { ...spec, sections: sections.map((s) => ({ ...s, note: s.note ?? "", text: written(s.text) })) }; }

/* The reports a role can open for a campaign, and how many of them have every part. One count, used everywhere. */
export function reportsFor(pack: Pack, role: string, campaign: string) {
  const type = pack.campaigns.find((c) => c.name === campaign)?.type, list = pack.reports.filter((r) => (!type || !r.campaignTypes.length || r.campaignTypes.includes(type)) && (role !== "partner" || forAudience({ ...fromReport(pack, r, campaign), audience: "partner" }).sections.some((s) => s.query.kind)));
  return { list, full: list.filter((r) => !fromReport(pack, r, campaign).missing?.length).length };
}
export const countWords = (n: number, full: number) => `${n} ${n === 1 ? "report" : "reports"}${full < n ? `, ${full} complete` : ""}`;

/* ---------- undo ---------- */
export function useHistory(init: Spec) {
  const [st, set] = useState({ past: [] as Spec[], now: init, next: [] as Spec[] });
  const tag = useRef({ k: "", t: 0 });
  return useMemo(() => ({
    spec: st.now, canUndo: st.past.length > 0, canRedo: st.next.length > 0,
    change(fn: (s: Spec) => Spec, key = "") {
      // Typing in one box counts as one step, not one per letter.
      const same = key !== "" && tag.current.k === key && Date.now() - tag.current.t < 1500; tag.current = { k: key, t: Date.now() };
      set((o) => { const now = fn(o.now); return now === o.now ? o : { past: same ? o.past : [...o.past.slice(-99), o.now], now, next: [] }; });
    },
    undo() { tag.current.k = ""; set((o) => o.past.length ? { past: o.past.slice(0, -1), now: o.past.at(-1)!, next: [o.now, ...o.next] } : o); },
    redo() { tag.current.k = ""; set((o) => o.next.length ? { past: [...o.past, o.now], now: o.next[0], next: o.next.slice(1) } : o); },
    amend(p: Partial<Spec>) { set((o) => ({ ...o, now: { ...o.now, ...p } })); },
  }), [st]);
}

/** A part that came back empty-handed: closed to this person, or a question the data can't answer for anybody. Only the first is about their role. */
const without = (s: Section, note?: string): Section => ({ ...s, hidden: note?.replace(/^.*?:\s*/, "") ?? "You can see totals instead.", ...(note && /^ is left out: it cannot be /.test(note) ? { misfit: true } : {}) });
/* The role's area is worked into every query by the sharing service, so the page shows what a file or a message would. */
const scopes = new Map<string, Promise<{ spec: Spec; notes: any[]; covers?: Covers | null }>>();
/** What a partner version's figures cover, in the sharing service's own words: `what` is the campaign or certain cycles. Missing for our own staff. */
export type Covers = { what: "campaign" | "cycle"; cycles: string[]; from: string | null; to: string | null };
export type Scoped = { spec: Spec; notes: string[]; pending: boolean; covers?: Covers | null };
/** The parts of a report this partner gets, by id. Asked of the sharing service with the parts left in a partner version. */
export async function openTo(app: App, given: Spec): Promise<Set<string>> {
  const spec = { ...given, audience: "partner" as const }, sections = forAudience(spec).sections.filter((s) => s.query.kind); const all = new Set(sections.map((s) => s.id)); if (!all.size || !app.share) return all;
  const d = await share(app.role, "/scope", "POST", { spec: { ...spec, sections: sections.map((s) => ({ ...s, title: s.title || "Untitled", text: "" })) } }), left = new Set((d.spec.sections as { id: string }[]).map((s) => s.id));
  return new Set([...all].filter((id) => left.has(id)));
}
export function useScoped(app: App, spec: Spec): Scoped | null {
  const k = app.share ? person.value.id + JSON.stringify([spec.filters, spec.audience, spec.sections.map((s) => [s.id, s.query, s.show])]) : "";
  const [v, set] = useState<{ k: string; role: string; by: Map<string, Section>; notes: string[]; covers?: Covers | null } | null>(null);
  useEffect(() => {
    if (!k) { set(null); return; } let live = true;
    if (!scopes.has(k)) scopes.set(k, share(app.role, "/scope", "POST", { spec: { ...spec, sections: spec.sections.filter((s) => s.query.kind).map((s) => ({ ...s, title: s.title || "Untitled", text: "" })) } }));
    scopes.get(k)!.then((d) => {
      const got = new Map(d.spec.sections.map((s) => [s.id, s])), notes = (d.notes ?? []).map((n: any) => typeof n === "string" ? n : n.message ?? n.plain ?? "").filter(Boolean) as string[];
      const by = new Map(spec.sections.map((s) => [s.id, !s.query.kind ? s : got.has(s.id) ? { ...s, query: got.get(s.id)!.query } : without(s, notes.find((n) => n.startsWith(`"${s.title}"`))?.slice((s.title || "").length + 2))]));
      if (live) set({ k, role: app.role, by, covers: d.covers, notes: notes.filter((n) => !/is hidden (for your role|in a partner)/.test(n)) });
    }).catch((e) => { scopes.delete(k); if (live) set({ k, role: app.role, by: new Map(), notes: [e instanceof ShareError && e.status === 422 ? e.message : "The area limits for this role could not be applied just now, so nothing is shown. Try again in a moment."] }); });
    return () => { live = false; };
  }, [k]);
  if (!k) return null;
  // Never show numbers this role's limits haven't been applied to: keep the last checked version, or wait.
  const ok = v?.role === app.role ? v : null, pending = ok?.k !== k;
  // What stands beside a figure is what was asked, never what the report wished for: where the service took the days away, they aren't said.
  const lost = (s: Section, g?: Section) => !!g && !g.hidden && !!s.query.time && !g.query.time, range = spec.sections.some((s) => lost(s, ok?.by.get(s.id))) ? undefined : spec.range;
  return { pending, covers: pending ? null : ok?.covers, notes: ok?.notes ?? [], spec: { ...spec, range, filters: [], sections: spec.sections.map((s) => { const g = ok?.by.get(s.id); if (!s.query.kind) return s; if (!g) return { ...s, hidden: pending ? "wait" : "The limits for this role could not be applied." }; return { ...s, show: g.show, query: g.query, ...(lost(s, g) ? { covers: "The whole campaign" } : {}), mapMeasure: pending ? g.mapMeasure : s.mapMeasure, hidden: g.hidden, misfit: g.misfit }; }) } };
}

/* For numbers read outside the page (ready-made sentences, counts, the issues log): the same limits, or nothing at all. */
export async function scopeNow(app: Pick<App, "share" | "role" | "checked">, spec: Spec): Promise<Spec> {
  if (!app.share) return spec;
  const d = await share(app.role, "/scope", "POST", { spec: { ...spec, sections: spec.sections.filter((s) => s.query.kind).map((s) => ({ ...s, title: s.title || "Untitled", text: "" })) } });
  const got = new Map((d.spec?.sections ?? []).map((s: Section) => [s.id, s.query]));
  return { ...spec, filters: [], sections: spec.sections.filter((s) => got.has(s.id)).map((s) => ({ ...s, query: got.get(s.id) as Section["query"] })) };
}
