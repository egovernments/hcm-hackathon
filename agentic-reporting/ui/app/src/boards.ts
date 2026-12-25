/* Superset beside this app: where it is for this visitor, and which dashboards they may open. Home's list, the Dashboards tab and the link
   from a report back to its dashboard all read it here, so they never disagree and never show an address the visitor can't reach. */
import { signal } from "@preact/signals";
import { hasDashboards, inHouse, people, signedIn } from "./access.ts";

export type Board = { id: string; title: string };
/** Superset's address for this visitor: "/superset" where it shares ours, its private address in the house, "" where it can't be reached. */
export const superset = signal("");
export const boards = signal<Board[]>([]);
/** Asked once after the sign-in. A role without dashboards gets no tab; when we can't tell, the tab stays and its page says what is wrong. */
export function loadBoards(again = true) { const p = load(again); listed = Promise.race([p, new Promise<void>((r) => setTimeout(r, 6000))]); return p; }
/** The bridge answers two questions of one person at a time. What can wait asks after the list, or after six seconds. */
export let listed: Promise<unknown> = Promise.resolve();
async function load(again: boolean) {
  if (!hasDashboards.value) return;
  try {
    const s = await (await fetch("/dashboards/setup", { signal: AbortSignal.timeout(8000) })).json(); superset.value = s.shared || inHouse ? s.superset ?? "" : "";
    if (!signedIn.value) return;
    const r = await fetch("/dashboards/list", { signal: AbortSignal.timeout(20000) }), d = await r.json().catch(() => null);
    if (r.status === 403) hasDashboards.value = false; else if (r.ok && d?.known && Array.isArray(d.items)) { boards.value = d.items; if (!d.items.length) hasDashboards.value = false; return; }
  } catch { /* the page itself says what is wrong */ }
  if (signedIn.value && again) setTimeout(() => loadBoards(false), 15_000); // busy just now, mostly: once more, so that Home still gets its names
  // No list to go by, or Superset hasn't met this person yet. The tab stays, except for partners: no dashboard is open to them.
  if (signedIn.value && people.value[0]?.role === "partner") hasDashboards.value = false;
}
/** The dashboard's address for this visitor. The part after Superset's own path stays, with its filters. "" when they can't get there from here. */
export function boardUrl(url: string, base = superset.value): string {
  let u: URL; try { u = new URL(url); } catch { return ""; }
  const i = u.pathname.indexOf("/superset/dashboard/"); if (i < 0) return inHouse ? url : "";
  return base ? base + u.pathname.slice(i) + u.search : inHouse ? url : "";
}
export const openBoard = (id: string) => `${superset.value}/superset/dashboard/${id}/`;
