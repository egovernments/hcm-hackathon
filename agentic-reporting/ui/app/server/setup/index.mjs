// Everything under /setup/api/: what the pages #/setup, #/campaigns and #/integrations ask. The sign-in happened before (server.mjs), so req.person and the token are there.
import { loadPolicy } from "../../../../platform/access/lib/policy.mjs";
import { catalogue, No } from "./dates.mjs";
import { isOpen, quiet, quietRights } from "./quiet.mjs"; // setting up without seeing figures
import { NO_DEMO } from "../mode.mjs";
import { openToPartners } from "../settings.mjs";
import { body, call, DATA_TENANT, logged, mustSetUp, note, outside, OWN_ID, rights, SELF, share } from "./base.mjs";
import { explained, rows } from "./figures.mjs";
import { mine, sendOf, setup, small, types, typesFor } from "./lists.mjs";
import { pageView, parts, preview, previewPart } from "./preview.mjs";
import { draft, once, removeDraft, save, test, toSuperset } from "./save.mjs";
import { newType, offer, saveType } from "./types.mjs";

const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };

const API = {
  "GET /api/types": (req) => types(req), "GET /api/setup": (req, q) => setup(req, q), "GET /api/parts": (req, q) => parts(req, q),
  "POST /api/preview": (req) => preview(req), "POST /api/pageview": (req) => pageView(req), "POST /api/save": (req) => save(req), "POST /api/draft": (req) => draft(req), "POST /api/draft/remove": (req) => removeDraft(req), "POST /api/once": (req) => once(req),
  "POST /api/explain": (req) => explained(req), "POST /api/rows": (req) => rows(req), "POST /api/superset": (req) => toSuperset(req), "POST /api/test": (req) => test(req),
  "POST /api/pause": async (req) => { const { me } = await mustSetUp(req), b = await body(req), out = []; for (const id of b.ids ?? []) out.push(sendOf((await share(req, `/schedules/${encodeURIComponent(id)}`, { method: "PATCH", body: { active: !!b.active } })).schedule, me)); return { sends: out }; },
  "POST /api/type": (req) => newType(req), "POST /api/type/save": (req) => saveType(req), "POST /api/type/offer": (req) => offer(req),
  "POST /api/type/remove": async (req) => { await mustSetUp(req); const b = await body(req), t = (await typesFor(req)).find((x) => x.id === b.type); if (t?.right !== "own") throw new No(403, "NOT_YOURS", "Only its author can remove this report type.");
    const { sends } = await mine(req, (await share(req, "/me")).me); if (sends.some((s) => s.type === t.id && s.active)) throw new No(409, "BEING_SENT", "This report is still being sent. Stop sending it first."); await share(req, `/templates/${encodeURIComponent(t.id)}`, { method: "DELETE" }); return { ok: true }; },
  "POST /api/titles": async (req) => { const { question, titles, notShown } = await share(req, "/partner-titles", { method: "POST", body: { spec: (await body(req)).spec } }); return { question, titles, notShown }; },
  "POST /api/next": async (req) => { const b = await body(req), x = await share(req, "/schedules/check", { method: "POST", body: { reportId: b.report, when: b.when, to: b.to } }); return { next: x.nextRuns?.[0] ?? null, startNote: x.startNote ?? null }; },
  "GET /api/message": async (req, q) => { const { preview: p } = await share(req, "/preview", { method: "POST", body: { reportId: q.get("report"), channel: q.get("channel") } }); return { text: p.text, notice: p.notice }; },
  "GET /api/campaigns": async (req) => { const [c, { me }] = await Promise.all([call(req, SELF, "/r/campaigns.json"), share(req, "/me")]), { sends } = await mine(req, me);
    return { me: small(me), can: rights(me), area: c.area, campaigns: c.campaigns.map((x) => ({ ...x, sends: sends.filter((s) => s.campaign === x.name && s.active) })) }; },
  "GET /api/channels": async (req) => { const [{ me }, o] = await Promise.all([share(req, "/me"), share(req, "/options")]); return { me: small(me), channels: o.channels, ...(outside() ? { testInbox: "/r/inbox", own: true } /* the reports app's Inbox: what was sent to this person */ : { testInbox: o.testInbox }) }; },
};
// ---- the access administrator: a short list of their own, everything else is closed before anything is asked
const DEMO_TENANT = () => { try { const T = loadPolicy().data.tenants; return Object.keys(T).find((t) => T[t].rows === DATA_TENANT); } catch { return null; } };
const ONLY_SETUP = quiet({ No, catalogue, store: {
  options: (req) => share(req, "/setup/options").catch(notThere), list: async (req) => (await share(req, "/setup/schedules").catch(notThere))?.schedules ?? null,
  put: async (req, id, body) => (await share(req, `/setup/schedules${id ? `/${encodeURIComponent(id)}` : ""}`, { method: id ? "PATCH" : "POST", body })).schedule } });
function notThere(e) { if ([403, 404].includes(e.status)) return null; throw e; } // a sharing service without this part yet
async function quietly(req, r, p, u) {
  if (!isOpen(p)) throw new No(403, "NO_FIGURES", "You set reports up without seeing figures, so this is closed to you.");
  const page = req.headers["x-page-person"]; if (page && req.person && page !== `${req.person.tenant}:${req.person.sub}`) throw new No(409, "OTHER_PERSON", "Somebody else has signed in since this page was opened. Nothing was saved.");
  const f = ONLY_SETUP[`${req.method} ${p}`]; if (!f) throw new No(404, "NOT_FOUND", "There is nothing here."); return f(req, r, req.method === "POST" ? await body(req) : null, u.searchParams);
}
const SHOWS = ["preview", "pageview", "explain", "rows", "titles", "once", "test"].map((x) => `/api/${x}`);
/** While the catalogue is missing or broken nobody can say what is open to partners: they get nothing here, as on every other page, and nobody else gets a partner version. Saving goes on, so that no work is lost. */
async function notForPartners(req, p) {
  const { whoAsks } = await import("../lens.mjs"); // the app has it loaded; here only when it is needed
  await whoAsks(req).catch((e) => { throw new No(e.status ?? 503, e.code ?? "BUSY", e.status ? e.message : "Your access could not be checked just now."); });
  if (req.method === "POST" && SHOWS.includes(p) && (await body(req)).spec?.audience === "partner") throw new No(503, "BUSY", "A version for partners can't be made just now. Try again in a few minutes.");
}
/** `path` is what follows /setup, such as /api/types. */
export async function setupApi(req, res, path, u) {
  const p = path;
  try {
    logged(req, res, p);
    if (!p.startsWith("/api/")) throw new No(404, "NOT_FOUND", "There is nothing here.");
    // The browser says who may write here: only this app's own pages.
    if (req.method !== "GET" && !["same-origin", undefined].includes(req.headers["sec-fetch-site"])) throw new No(403, "OTHER_SITE", "This change came from another page.");
    const q = quietRights(req, { tenant: DEMO_TENANT(), demo: !NO_DEMO }); if (q) return json(res, 200, await quietly(req, q, p, u));
    if (!openToPartners()) await notForPartners(req, p);
    // The page says for whom it was opened. Somebody else may have signed in since, in another tab: nothing typed by one person is saved as another.
    const page = req.headers["x-page-person"]; if (page && req.person && page !== `${req.person.tenant}:${req.person.sub}`) throw new No(409, "OTHER_PERSON", "Somebody else has signed in since this page was opened. Nothing was saved.");
    const f = API[`${req.method} ${p}`]; if (f) { if (req.method === "POST") await body(req); /* first, so that the log can name what was refused */ const out = await f(req, u.searchParams); if (req.method === "POST") note(req, out, OWN_ID); return json(res, 200, out); }
    const m = /^\/api\/preview\/([\w-]{20,40})\/(\d{1,3}|file\.pdf)$/.exec(p); if (m && req.method === "GET") return await previewPart(req, res, m[1], m[2]);
    throw new No(404, "NOT_FOUND", "There is nothing here.");
  } catch (e) {
    if (res.headersSent) return res.destroy();
    if (!(e instanceof No)) console.error("setup:", p, e.message);
    json(res, e.status ?? 500, { error: { code: e.code ?? "FAILED", message: e instanceof No ? e.message : "Something went wrong here. Try again." }, ...(e.saved && { saved: e.saved }), ...(e.texts && { texts: e.texts }) });
  }
}
