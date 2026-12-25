// "Open in Superset": a saved report becomes a dashboard of the person's own. The bridge (platform/bridge) does it; here is what the page needs around it.
// Asking writes nothing in Superset. The answer says what stays the same, what changes and what is not carried over, and gives an address that works once,
// for 15 minutes, for this person: only when it is opened is the dashboard written, with the person's own Superset sign-in.
const lines = (l) => (Array.isArray(l) ? l : []).map((x) => ({ part: String(x.part ?? ""), words: String(x.words ?? "") }));
/** The definition as the bridge takes it. The id stays the saved report's, so that sending again updates the same dashboard. */
export const specFor = (spec, id) => ({ id, title: spec.title, subtitle: spec.subtitle, campaign: spec.campaign, audience: spec.audience ?? "internal", filters: spec.filters ?? [], sections: spec.sections.map(({ id, title, note, show, query, text }) => ({ id, title, note, show, query, text })) });
/** An address from the bridge goes to a browser only if it is one of Superset's: under `root`, and of the one kind asked for. */
export function safe(url, root, kind) {
  let u, r; try { u = new URL(url); r = new URL(root); } catch { return null; }
  const base = r.pathname.replace(/\/$/, ""), path = kind === "go" ? /^\/report-bridge\/update\/[a-f0-9]{32}$/ : /^\/superset\/dashboard\/[\w-]+\/?$/;
  return u.origin === r.origin && !u.username && !u.password && u.pathname.startsWith(base + "/") && path.test(u.pathname.slice(base.length)) ? u.href : null;
}
/** The same address by way of the organisation's own sign-in, so that nobody new to Superset is asked for their organisation first. `tenant` comes from the person's sign-in. */
export function signedIn(url, root, tenant) {
  if (!url || !/^[\w-]+$/.test(tenant ?? "")) return url ?? null;
  const u = new URL(url); return `${root.replace(/\/$/, "")}/login/${tenant}?next=${u.pathname}`;
}
/** The bridge says the same around every reason: "Not on the dashboard: … A sentence says so in its place." The page says that once, above the list. */
const reason = (x) => { const w = x.words.replace(/^Not on the dashboard: /, "").replace(/ A sentence says so in its place\.$/, ""); return { ...x, words: w && w[0].toUpperCase() + w.slice(1) }; };
/** What the page shows. `roots`: Superset's public address, then others it may be reached at. */
export function shown(a, roots, tenant) {
  const first = (url, kind) => { for (const r of url ? roots : []) { const ok = safe(url, r, kind); if (ok) return signedIn(ok, r, tenant); } return null; };
  return { there: a.status !== "would_create", edited: a.status === "edited_in_superset" && !a.goTo, choose: !!a.choose, token: a.token ?? null, opens: String(a.opens ?? ""), charts: Number(a.charts ?? 0),
    edits: (Array.isArray(a.edits) ? a.edits : []).map((e) => String(e.words ?? `${e.name ?? ""}: ${e.what ?? ""}`)), kept: lines(a.kept), changed: lines(a.changed), lost: lines(a.lost).map(reason), goTo: first(a.goTo, "go"), url: first(a.url, "dashboard") };
}
