/* Who is this person, and what may they do? The only file that knows.
   Today it is a menu of made-up people and the sharing service's list of rights: a simulation that protects nothing.
   A real sign-in (docs/ARCHITECTURE.md, Keycloak) replaces the inside of this file: `people` becomes the one signed-in person,
   `credentials()` returns the token, and `me` is filled from its claims and the access policy. Nothing else has to change. */
import { at } from "./base.ts";
import { computed, signal } from "@preact/signals";
import { kept } from "./kept.ts";
import { trouble } from "./trouble.ts";

export type Person = { id: string; role: string; label: string; code: string | null };
/** Used until the share service answers; the same made-up people it lists. */
const PEOPLE: Person[] = [["national", "national", null], ["state", "state", "Zemebodor"], ["district", "district", "Zemebodor|Belepim"], ["district-2", "district", "Zemebodor|Kelodor"], ["supervisor", "supervisor", "Zemebodor|Belepim|Triavizu"], ["supervisor-2", "supervisor", "Zemebodor|Kelodor|Pluarambo"], ["partner", "partner", "Zemebodor"], ["analyst", "analyst", "Zemebodor"]].map(([id, role, code]) => ({ id: id!, role: role!, code, label: "" }));

/** Everyone the menu offers, and the one chosen. */
export const people = signal<Person[]>(PEOPLE);
export const personId = kept("person", "district");
export const person = computed(() => people.value.find((p) => p.id === personId.value) ?? people.value.find((p) => p.role === "district") ?? people.value[0]);
export const switchTo = (id: string) => { personId.value = id; };
/** The rights and limits that came back for this person. Empty until they are known. */
export const me = signal<{ plain: string; files?: string[]; limits: { sql?: boolean; smallCounts?: string | null }; id: string; role: string; label: string; area?: { code: string; label: string }; can: Record<string, boolean> } | null>(null);
/** May they? Unknown counts as yes here: the service refuses anyway, and says why. */
export const may = (action: string) => me.value?.can?.[action] !== false;
/** May they do any form of it, such as "share" by app, email or partner? */
/** Is there anyone this person may send a report to? The same question as on the reading page. If the list can't be read, Send stays: its window says what is wrong. */
export const anyoneToSend = async (list: () => Promise<{ people?: unknown[] }>) => list().then((d) => !Array.isArray(d.people) || d.people.length > 0, () => true);
export const mayAny = (kind: string) => { const l = Object.entries(me.value?.can ?? {}).filter(([k]) => k === kind || k.startsWith(kind + ".")); return !l.length || l.some(([, v]) => v); };
/** The person signed in with Keycloak, or null while the menu of demo people is used. */
export const signedIn = signal<{ name: string; username: string } | null>(null);
/** With everything saved, the page goes to the sign-in, so no figures stay on a screen after a sign-out. With work that could not be saved it stays, says so, and offers the sign-in in another tab. */
const works = new Set<() => boolean>(), atWork = () => [...works].some((f) => f()); export const setAtWork = (f: () => boolean) => { works.add(f); };
/** "ended": the sign-in is over while something is not saved yet. The page is covered, so nobody reads the figures of the person before; what was typed stays under it.
    "away": Keycloak doesn't answer, so our server gives no figures either. What is on the page stays, and says why nothing new comes. */
export const gate = signal<"" | "ended" | "away">("");
/** On the way out: nothing may send this page anywhere else. */
let leaving = false;
const ended = () => { if (leaving) return; if (atWork()) { trouble.value = "signin"; gate.value = "ended"; } else toSignIn(); };
const toSignIn = () => { location.href = at("/auth/login?") + new URLSearchParams({ next: location.pathname + location.search + location.hash }); };
/** On its public name the app stands alone: signing in, the front door and Superset have private addresses that nobody outside can open. */
export const inHouse = /^(127\.|localhost$)/.test(location.hostname);
/** No demo people here: only a sign-in counts, and the page never names one. Outside the house that is so until the server says otherwise. */
let mustSignIn = !inHouse;
/** Nobody is signed in where only a sign-in counts: the page with the button, and nothing behind it. "down": we couldn't even ask. */
export const door = signal<"" | "open" | "down">("");
/** What the server calls this data, known before anyone has signed in. */
export const label = signal("");
/** Does this v1 show the Dashboards page? Its server says so with the first answer. */
export const hasDashboards = signal(false);
/** Tools this address doesn't have ("chat", "superset"): the page offers none of them. */
export const without = signal<string[]>([]);
/** Where the report writer is, if this v1 has one beside it. Its server says so too (WRITER). */
export const writer = signal("");
/** Another tool of ours can open the chat here: ?chat=open. It leaves the address at once, so a reload doesn't open it again. */
try { const u = new URL(location.href); if (u.searchParams.get("chat") === "open") { sessionStorage.setItem("cr.chat.open", "1"); u.searchParams.delete("chat"); history.replaceState(null, "", u.pathname + u.search + u.hash); } } catch { /* the page just opens */ }
/** The two screens from before, while this app stands beside them; "" where there is no link. */
export const before = signal({ app: "", setup: "" });
/** True once it is known whether someone is signed in. Nothing may be asked in a person's name before. Without demo people and without a sign-in it stays false, and the page is on its way to the sign-in. */
export const sure = signal(false);
/** Asked once before the first screen, then every minute: a sign-out elsewhere or a changed role must not leave old figures on a screen. */
export async function whoIsSignedIn() { try { await look(); } finally { if (!door.value) sure.value = true; } }
async function look() {
  let r: Response; try { r = await fetch("/auth/me", { redirect: "manual" }); if (r.type === "opaqueredirect") { trouble.value = "signin"; return; } label.value = r.headers.get("x-data-label") ?? ""; hasDashboards.value = r.headers.get("x-dashboards") === "1"; without.value = (r.headers.get("x-without") ?? "").split(",").filter(Boolean); writer.value = /^https?:\/\//.test(r.headers.get("x-writer") ?? "") ? r.headers.get("x-writer")! : ""; { const web = (h: string) => (/^https?:\/\//.test(r.headers.get(h) ?? "") ? r.headers.get(h)! : ""); before.value = { app: web("x-old-app"), setup: web("x-old-setup") }; } mustSignIn = r.headers.get("x-sign-in") === "must"; if (!signedIn.value && r.headers.get("x-sign-in") === "must" && (r.status === 401 || (r.ok && !(await r.clone().json()).person))) { door.value = "open"; return; } if (!r.ok) await r.text(); } catch { if (mustSignIn && !signedIn.value) door.value = "down"; return; }
  if (mustSignIn && !signedIn.value && r.status >= 500) { door.value = "down"; return; }
  if (r.status === 401) { if (signedIn.value) ended(); return; }
  if (r.status >= 500) { if (signedIn.value && gate.value !== "ended") gate.value = "away"; return; }
  if (!r.ok) return;
  const p = (await r.json()).person; if (!p) { if (signedIn.value) ended(); return; }
  const id = `${p.tenant}:${p.sub}`, code = p.areas.length === 1 && p.areas[0] !== "*" ? p.areas[0].replaceAll("/", "|") : null, role = p.roles[0] ?? "", was = people.value[0];
  // Someone else, or someone with other rights: a new page, with nothing of the one before. Their unsaved words can't be kept for them any more, so the browser isn't to ask about them.
  if (!signedIn.value) watch(); else if (was && (was.id !== id || was.role !== role || was.code !== code)) { if (was.id !== id) { trouble.value = ""; gate.value = "ended"; } return location.reload(); }
  gate.value = "";
  if (trouble.value === "signin") trouble.value = "";
  signedIn.value = { name: p.name || p.username, username: p.username };
  people.value = [{ id, role, code, label: p.name || p.username }];
}
/** Signed in, the page looks again every minute, when the person comes back to it, and as soon as any answer says that the sign-in is over or can't be checked. */
let lately = 0; const again = () => { if (!signedIn.peek() || Date.now() - lately < 1500) return; lately = Date.now(); whoIsSignedIn(); };
function watch() {
  setInterval(whoIsSignedIn, 60_000); addEventListener("focus", again); addEventListener("pageshow", (e) => { if (e.persisted) again(); }); document.addEventListener("visibilitychange", () => { if (!document.hidden) again(); });
  const real = window.fetch; window.fetch = async (...a) => { const r = await real(...a); if ((r.status === 401 || r.status === 503) && r.url.startsWith(location.origin) && !/\/auth\/me$/.test(r.url)) setTimeout(again, 0); return r; };
}
/** A sign-out is said to the other tabs, so they look again at once instead of within a minute. */
const tabs = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("cr.who"); if (tabs) tabs.onmessage = () => { signedOut.value++; setTimeout(whoIsSignedIn, 1200); };
export const signedOut = signal(0);
export const sayGone = () => { signedOut.value++; tabs?.postMessage("out"); };
/** Signs out: the link itself leads to /auth/logout. On an address shared with Superset our server ends its cookies in the same answer. Never ask Superset to sign out first:
    it ends ours as well, and then nobody can tell Keycloak any more, so the next person on this computer would get in without a password. */
export const leave = () => { leaving = true; setTimeout(() => { leaving = false; }, 20_000); sayGone(); };
/** Goes with every request that depends on who is asking. Signed in, the server adds the token itself and the page never holds it. */
export const credentials = (): Record<string, string> => (signedIn.value || mustSignIn ? {} : { "x-demo-role": person.value.role, "x-demo-person": person.value.id });
/** The part of an area code two people share decides whether they work in the same district. */
export const sameDistrict = (p: Person) => { const d = (x: Person) => x.code?.split("|")[1]; return !!d(p) && d(p) === d(person.value); };
/** The address of a reading page (src/read/). While people are a menu, it carries who is asking, so the reader stays the same person. */
export const readerUrl = (what: string, id = "") => { const q = new URLSearchParams({ ...(id && { id }), ...(!signedIn.value && { as: person.value.id }) }); return `/r/${what}${q.size ? "?" + q : ""}`; };
/** The same address without a person in it, to pass on to others. */
export const readerLink = (id: string) => `${location.origin}${at(`/r/${id}`)}`;
