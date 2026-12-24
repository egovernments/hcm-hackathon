import { ask as again } from "../net.ts";
import { computed, effect, signal } from "@preact/signals";
import type { Ask, Message, Model, Place, Query, Section, Turn } from "./types.ts";
import { STRINGS, type Lang } from "./strings.ts";
import { credentials, me, people, person, signedIn, type Person } from "../access.ts";
import { kept } from "../kept.ts";
import { mine } from "../mine.ts";
import type { Spec } from "../types.ts";
import { answer, askKey, limits, type Answer, type Ctx } from "./ask.ts";

export { me, people, person, personId, type Person } from "../access.ts";
/** This account may see no figures at all, and why. That is a rule and no fault, so nothing offers to try again. */ export const closed = signal("");
export const uid = () => Math.random().toString(36).slice(2, 9);


export const lang = kept<Lang>("lang", "en");
export const theme = kept<string>("look", "digit");
export const model = signal<Model | null>(null);
export const pending = signal<Model | null>(null);
export const down = signal(false);
export const starting = signal(false);
export const services = signal<{ export: string[] | null; share: boolean }>({ export: null, share: false });
export type Opts = { campaigns: { id: string }[]; formats: string[]; conditions: { key: string; label: string; available: boolean; when: unknown }[]; people: { id: string; role: string; label: string }[] };
export const opts = signal<Opts | null>(null);
export const inbox = signal<Message[]>([]);
/** Two campaigns, never added together. This is the one being looked at where a place has both. */
export const campaign = kept<string>("campaign", "");
export const can = signal<Record<string, boolean> | null>(null);

export const turns = mine<Turn[]>("turns", []);
/** What the editor offers to Home and Ask. The app fills it in when it starts. */
export const bridge = { add: (_: Section[], _title: string, _campaign: string, _area: Place | null) => {}, template: (_key: string, _area: Place | null, _campaign: string) => {}, open: (_id: string) => {}, start: (_: Spec) => {}, fresh: () => {} };
/** The report an answer would go into, if one is open. */
/** How many reports this person can open, and how many have every part. The app counts them once. */
export const ready = signal<{ all: number; full: number } | null>(null);
export const target = signal<string | null>(null);
export const say = signal<{ text: string; action?: { label: string; run: () => void } } | null>(null);
let sayTimer = 0; export function toast(text: string, action?: { label: string; run: () => void }) { say.value = { text, action }; clearTimeout(sayTimer); sayTimer = window.setTimeout(() => (say.value = null), action ? 7000 : 4500); }

/** Which set of made-up data this is, when the data says so. */
/** What this data is called, from the server's setting. Nothing is said before the server has said it. */
export const dataLabel = computed(() => { const l = model.value?.dataLabel ?? ""; return l === "Made-up data" && lang.value === "fr" ? "Données fictives" : l; });
export const dataVersion = computed(() => { const v = model.value?.dims.find((d) => d.key === "data_version")?.values?.[0]; return v ? ` (${v})` : ""; });
export const s = computed(() => STRINGS[lang.value]);
/** Partners see only what the catalogue marks as safe for them, and no place below a district. Anything unmarked stays inside. */
export const view = computed<Model | null>(() => {
  const m = model.value; if (!m || person.value.role !== "partner") return m;
  const hide = new Set(m.dims.filter((d) => !d.safe || d.role === "team" || (d.level ?? 0) > 2).map((d) => d.key));
  return { ...m, flags: [], issues: [], dims: m.dims.filter((d) => !hide.has(d.key)), places: Object.fromEntries(Object.entries(m.places).filter(([k]) => !hide.has(k))),
    measures: m.measures.filter((x) => x.safe).map((x) => ({ ...x, dims: x.dims.filter((d) => !hide.has(d)) })),
    reports: m.reports.map((r) => ({ ...r, sections: r.sections.filter((q) => q.partnerSafe === true && q.query?.kind !== "rows" && ![q.query?.dimension, q.query?.by].some((k) => k && hide.has(k)) && [q.query?.measure, ...(q.query?.measures ?? [])].every((k) => !k || m.measures.find((x) => x.key === k)?.safe)) })).filter((r) => r.sections.some((q) => q.query?.kind)) };
});
export const ctx = computed<Ctx | null>(() => (view.value ? { own: home.value, m: view.value, s: s.value, lang: lang.value, camp: campaign.value, small: person.value.role === "partner" } : null));
/** The person's own place, found in whatever place keys the data has today. Null means everywhere. */
export const home = computed<Place | null>(() => (view.value ? placeOf(view.value, person.value) : null));
/** Area codes run from the widest place to the person's own: "Zemebodor|Kelodor". */
export function placeOf(m: Model, p: Person): Place | null {
  if (!p.code || p.code === "*" || p.role === "national") return null;
  const dims = m.dims.filter((d) => d.role === "place" && !d.coded && m.places[d.key]).sort((a, b) => a.level! - b.level!);
  for (const n of [p.code, ...p.code.split(/[|,]\s*/).reverse()]) for (const d of dims) if (n && m.places[d.key][n]) return { dim: d.key, value: n };
  // The area is not in this data: start in the districts with the most to look at.
  const want = p.role === "state" ? 1 : p.role === "supervisor" ? 3 : 2, d = dims.find((d) => d.level === want) ?? dims[0]; if (!d) return null;
  const n: Record<string, number> = {}; for (const f of model.value!.flags) if (f[d.key] !== undefined || m.places[d.key][f.area ?? ""]) { const v = f[d.key] ?? f.area; n[v] = (n[v] ?? 0) + 1; }
  const all = Object.keys(m.places[d.key]).sort((a, b) => (n[b] ?? 0) - (n[a] ?? 0) || a.localeCompare(b, "en", { numeric: true })); return all.length ? { dim: d.key, value: all[p.id.endsWith("-2") && all.length > 1 ? 1 : 0] } : null;
}
effect(() => { document.documentElement.dataset.theme = theme.value; });
effect(() => { document.documentElement.lang = lang.value; });

// ---- data -------------------------------------------------------------------------------------------------------
export class Refused extends Error { code: string; constructor(m: string, code = "") { super(m); this.code = code; } }
/** What the data service says it counted, by question. */
export const told = new Map<string, string>();
const memo = new Map<string, Promise<string[][]>>();
/** Runs one query. The first row is the headings. */
export function runQuery(m: Model, q: Query): Promise<string[][]> {
  const key = person.value.id + m.version + JSON.stringify(q); let p = memo.get(key);
  if (!p) { p = (async () => { const r = await again(`/guide/q?q=${encodeURIComponent(JSON.stringify(q))}`), j = await r.json(); if (!r.ok) throw new Refused(j.error, j.code); if (j.d) told.set(JSON.stringify(q), j.d); return j.t; })(); p.catch(() => memo.delete(key)); memo.set(key, p); if (memo.size > 300) memo.delete(memo.keys().next().value!); }
  return p;
}
/** The place outside this person's area that a typed question names, or ""; null when that could not be checked. The names themselves never come here. */
export async function farIn(m: Model, q: string): Promise<string | null> {
  if (!m.limited) return "";
  try { const r = await again("/guide/elsewhere", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ q }) }); const j = await r.json(); return r.ok && typeof j.name === "string" ? j.name : null; } catch { return null; }
}
const done = new Map<string, Promise<Answer>>();
export function getAnswer(c: Ctx, a: Ask): Promise<Answer> {
  const key = c.m.version + c.lang + person.value.id + askKey(a); let p = done.get(key);
  if (!p) { p = answer(c, a, (q) => runQuery(c.m, q)); p.catch(() => done.delete(key)); done.set(key, p); } return p;
}
/** Home needs only a short description of the data; the full one comes when another place opens. */
const atHome = () => /^#?\/?(home)?$/.test(location.hash) && !/[?&](report|template)=/.test(location.search);
let next: ReturnType<typeof setTimeout> | undefined; const later = (ms: number) => { clearTimeout(next); next = setTimeout(loadModel, ms); };
export async function loadModel() {
  const asked = person.value.id, short = atHome() && (!model.value || !!model.value.home);
  try {
    const r = await again("/guide/model" + (short ? "?home=1" : ""));
    if (r.status === 503 && (await r.clone().json().catch(() => ({}))).error === "starting") { starting.value = true; later(2500); return; }
    if (r.status === 403) { const why = (await r.json().catch(() => ({}))).error; if (asked === person.value.id) { closed.value = why || "This account sees no reports or numbers."; down.value = false; } return; }
    if (!r.ok) throw new Error(String(r.status));
    const raw = await r.json(); if (asked !== person.value.id) return; const m: Model = { ...raw, measures: raw.measures.map((x: any) => ({ dims: [], no: {}, ...(x.availability === "now" ? raw.fits[x.entity] : {}), ...x })) }; if (m.limits) Object.assign(limits, m.limits); starting.value = false; down.value = false; closed.value = "";
    if (!model.value || model.value.version === m.version || (model.value.home && !m.home)) { if (!model.value || (model.value.home && !m.home)) model.value = m; } else pending.value = m;
  } catch { down.value = true; if (!model.value) later(5000); } // nothing on the screen yet: don't wait for the next minute
}
export async function loadServices() {
  try { services.value = await (await again("/guide/services")).json(); } catch { return; }
  if (!services.value.share) { can.value = null; return; }
  try {
    const j = await (await again("/share/roles")).json(); const list: Person[] = (j.roles ?? []).flatMap((r: any) => (r.people ?? []).map((p: any) => ({ id: p.id, role: r.key, label: p.label ?? "", code: typeof p.area === "string" ? p.area : p.area?.code ?? null })));
    if (list.length && !signedIn.value) people.value = list; await loadMe();
  } catch { /* keep the built-in list */ }
}
/** Messages from trying a schedule out, and from this project's own test runs, are not news. The test inbox still has them all. */
function tidy(l: any[]) { const seen = new Set<string>(); return l.filter((x) => { const t = x.report?.title ?? "", k = x.channel + (x.subject ?? x.text) + t; if (/^\[Test run\]/.test(x.subject ?? "") || /\btest\b|^(access|live|sign-in|link) (check|proof)/i.test(t) || seen.has(k)) return false; seen.add(k); return true; }).slice(0, 20); }
/** A message outlives its report: one that was deleted, or is no longer shared with this person, is not offered. When the lists can't be read everything stays, and opening it says what is wrong. */
async function opens(l: any[]) {
  if (!l.some((x) => x.report?.id)) return l;
  const lists = await Promise.all([share("/reports"), share("/templates")]).catch(() => null); if (!lists) return l;
  const [a, b] = [lists[0]?.reports, lists[1]?.templates]; if (!Array.isArray(a) || !Array.isArray(b)) return l;
  const ids = new Set([...a, ...b].map((r: any) => r.id)); return l.filter((x) => !x.report?.id || ids.has(x.report.id));
}
export async function loadMe() { if (!services.value.share) return; try { const r = await share("/me"); can.value = r.me?.can ?? null; me.value = r.me ?? null; opts.value = await share("/options"); const j = await share("/inbox"); inbox.value = tidy(await opens(j.messages ?? [])).map((x: any) => ({ id: x.id, title: x.report?.title, subject: x.subject ?? x.parts?.header ?? x.report?.title ?? "", text: x.text ?? x.parts?.body ?? "", at: x.at, channel: x.channel, simulated: !!x.simulated, report: x.report?.id })); } catch { can.value = null; } }
export async function share(path: string, init: RequestInit = {}): Promise<any> {
  const r = await ((init.method ?? "GET") === "GET" ? again : fetch)("/share" + path, { ...init, headers: { ...credentials(), ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Refused(j.error?.message ?? j.error ?? String(r.status), j.error?.code); return j;
}

// ---- conversation and report ------------------------------------------------------------------------------------
export const go = (t: "home" | "ask" | "reports" | "data") => { if (location.hash !== "#/" + t) location.hash = "/" + t; };
/** The newest question stands first on Ask, under the field. */
export function addTurn(t: Turn) { turns.value = [...turns.value.slice(-11), t]; go("ask"); requestAnimationFrame(() => requestAnimationFrame(() => scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }))); }
export const setTurn = (id: string, p: Record<string, unknown>) => { turns.value = turns.value.map((t) => (t.id === id ? ({ ...t, ...p } as Turn) : t)); };
export const askTurn = (ask: Ask, from?: string, view?: "map") => addTurn({ id: uid(), kind: "ask", ask, past: [], from, view });
export const patchTurn = (id: string, p: Partial<Extract<Turn, { kind: "ask" }>>) => { turns.value = turns.value.map((t) => (t.id === id ? ({ ...t, ...p } as Turn) : t)); };
