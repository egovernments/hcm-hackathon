// Everything under /dashboards/: which Superset dashboards a person may open, and how this address stands to Superset.
//   GET /dashboards/setup   { shared, frame, superset, me }   me: this person's name in Superset, null without a sign-in
//   GET /dashboards/list    { known, items: [{ id, title, make }] }   from the bridge, by Superset's own rules for this person.
//                           known false: Superset has not met them yet. make: where "Make a report" goes, if they may
// On an address shared with Superset the browser asks Superset itself which ones there are, and this only for `make`.
import { ours } from "./ours.mjs";
import { passOn } from "./access.mjs";
import { SHARED } from "./mine.mjs";

/** SUPERSET=off: this address has no way to Superset, so none is named, not even a private one. */
const OFF = ["off", ""].includes(process.env.SUPERSET), WHERE = OFF ? undefined : process.env.SUPERSET ?? process.env.SUPERSET_URL;
const BRIDGE = process.env.BRIDGE ?? process.env.BRIDGE_URL ?? "http://127.0.0.1:8521", SUPERSET = OFF ? "" : SHARED ? "/superset" : (WHERE ?? "http://127.0.0.1:8517").replace(/\/$/, "");
/** Off unless someone turns it on, and never across two addresses: a stock Superset refuses that. */
const FRAME = SHARED && process.env.DASHBOARD_FRAME === "1";
const ORIGINS = new Set([...(OFF ? [] : [WHERE ?? "http://127.0.0.1:8517"]), ...(SHARED && process.env.PUBLIC ? [process.env.PUBLIC] : [])].map((u) => new URL(u).origin));
/** Is this an address in the Superset of our settings? People are sent nowhere else. */
export const inSuperset = (u) => { try { const x = new URL(u); return ORIGINS.has(x.origin) && !x.username; } catch { return false; } };
/** A dashboard's address for a visitor of this address: only the path inside Superset is taken over. "" where there is no way there. */
export const boardHref = (u) => { try { const p = new URL(u).pathname, i = p.indexOf("/superset/dashboard/"); return SUPERSET && i >= 0 ? SUPERSET + p.slice(i) : ""; } catch { return ""; } };
const send = (res, status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };

export async function dashboards(req, res, what) {
  if (req.method !== "GET") return send(res, 405, { error: "This can only be read." });
  if (what === "setup") return send(res, 200, { shared: SHARED, frame: FRAME, superset: SUPERSET, me: req.person?.id ?? null });
  if (what !== "list") return send(res, 404, { error: "There is no such thing here." });
  if (!req.person) return send(res, 401, { code: "SIGN_IN", error: "Sign in to see your dashboards." });
  let r, d; try { r = await ours(BRIDGE + "/api/dashboards", { headers: passOn(req), redirect: "manual", signal: AbortSignal.timeout(20000) }); d = await r.json(); } catch { r = null; }
  if (r?.status === 403) return send(res, 403, { code: "NOT_ALLOWED", error: "Your role can't open dashboards." });
  // An answer that isn't a list is a fault, never "you have none".
  if (!r?.ok || !Array.isArray(d?.dashboards)) return send(res, 503, { code: "DOWN", error: "The list of dashboards isn't available just now." });
  return send(res, 200, { known: d.known !== false, items: d.dashboards.filter((x) => /^\d{1,9}$/.test(String(x.id))).map((x) => ({ id: String(x.id), title: String(x.title ?? "").slice(0, 200) || "Untitled dashboard", make: inSuperset(x.makeReport) ? x.makeReport : null })) });
}
