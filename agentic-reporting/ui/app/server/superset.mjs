// Everything under /from-superset/: reports that start in a Superset dashboard. The browser talks to this, and this talks to the bridge
// (port 8521) as the same person. Four questions and no more:
//   GET  /from-superset/draft/<id>                      the draft the "Make a report" button made
//   GET  /from-superset/changed/<dashboard>?since=<at>  has the dashboard changed since?
//   POST /from-superset/again/<dashboard>  {state, for} the same dashboard read afresh. Only Superset knows the person's sign-in there, so the
//                                                  answer is where to send the browser; it comes back with a new draft
//   POST /from-superset/file/<draft>       {spec, format} the report as a file, with the figures the draft holds
import { ours } from "./ours.mjs";
import { maySeeSql, passOn } from "./access.mjs";
import { inSuperset } from "./dashboards.mjs";

const BRIDGE = process.env.BRIDGE ?? process.env.BRIDGE_URL ?? "http://127.0.0.1:8521";
const ID = /^[\w.-]{1,120}$/, LIMIT = 8e6;

const WORDS = {
  sign_in: "Sign in to Superset first, then press “Make a report” again.",
  not_yours: "This draft was made by someone else, so it can't be opened here. Open the dashboard and make your own.",
  expired: "This draft has expired. Open the dashboard in Superset and press “Make a report” again.",
  missing: "There is no such draft. Open the dashboard in Superset and press “Make a report” again.",
  gone: "That dashboard is no longer in Superset. Your report is still here as it was.",
  again: "We need to know it is you. Open the dashboard in Superset, press “Make a report” there once, then come back and update.",
  too_long: "This draft is older than a week, so files with its figures can't be made any more. Update the report from the dashboard first.",
  not_allowed: "Your role can't read this dashboard.",
  down: "The link to Superset isn't running just now. Nothing is lost: try again in a moment.",
  odd: "Superset's answer could not be read, so nothing was changed.",
};
class Say extends Error { constructor(status, code, text, goTo) { super(text ?? WORDS[code]); this.status = status; this.code = code; this.goTo = goTo; } }
/** The bridge's way back in for one draft; no other address is passed on. */
const BACK = /^(https?:\/\/[\w.:-]+)?(\/superset)?\/report-bridge\/update\/r[a-f0-9]{40}$/;
const send = (res, status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };

/** Who is asking: the usual headers, and the bridge's own ticket. No other cookie leaves this server. */
function who(req) {
  const ticket = /(?:^|;\s*)(hack_bridge=[^;\s]+)/.exec(req.headers.cookie ?? "")?.[1];
  return { ...passOn(req), ...(ticket ? { cookie: ticket } : {}) };
}
async function read(stream) { let n = 0; const parts = []; for await (const c of stream) { n += c.length; if (n > LIMIT) throw new Say(502, "odd"); parts.push(c); } return Buffer.concat(parts).toString("utf8"); }

async function ask(req, path, kind, body) {
  let r, j;
  try { r = await ours(BRIDGE + path, { method: body ? "POST" : "GET", headers: { ...who(req), ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(kind === "changed" ? 8000 : 110000) }); } catch { throw new Say(503, "down"); }
  if (kind === "file" && r.ok) return r;
  try { j = JSON.parse(await read(r.body)); } catch { throw r.status >= 500 ? new Say(503, "down") : new Say(502, "odd"); }
  if (r.ok) return j;
  // Which of our own sentences fits; the bridge's code says more than its status does.
  const code = String(j?.error?.code ?? j?.code ?? "");
  // This draft can still be opened after a sign-in, so the bridge's own words and its way back stay.
  if (code === "sign_in_again" && kind === "draft" && typeof j.error?.message === "string") throw new Say(401, code, j.error.message.slice(0, 400), BACK.test(j.error.goTo ?? j.goTo ?? "") ? j.error.goTo ?? j.goTo : undefined);
  if (r.status === 401) throw new Say(401, kind === "draft" ? "sign_in" : "again");
  if (r.status === 410 || /expired/.test(code)) throw new Say(410, kind === "file" ? "too_long" : "expired");
  // The bridge's own sentence says which part can't go into the file, and why.
  if (kind === "file" && r.status < 500 && typeof j?.error?.message === "string") throw new Say(r.status, code || "odd", j.error.message.slice(0, 400));
  if (r.status === 403) throw new Say(403, code === "not_yours" ? "not_yours" : "not_allowed");
  if (r.status === 404) throw new Say(404, kind === "draft" ? "missing" : "gone");
  throw new Say(r.status >= 500 ? 503 : 502, r.status >= 500 ? "down" : "odd");
}

/** Takes the SQL out for people who may not see it. The bridge does this too; two locks are better than one. */
function withoutSql(m) {
  for (const d of [...(m.datasets ?? []), ...(m.dimensions ?? [])]) delete d.sql;
  for (const x of m.measures ?? []) if (x.formula?.sql) { const { sql, dialect, ...rest } = x.formula; x.formula = { words: "Worked out in Superset", ...rest }; }
  return m;
}
function model(req, u, j) {
  const m = j?.model ?? j;
  if (!m || !/^1\./.test(m.modelVersion ?? "") || !Array.isArray(m.sections)) throw new Say(502, "odd");
  if (m !== j) for (const k of ["changes", "draft"]) if (j[k] && !m[k]) m[k] = j[k];
  return maySeeSql(req, u) ? m : withoutSql(m);
}

export async function superset(req, res, rest, u) {
  try {
    const [what, id, more] = rest.split("/");
    if (more !== undefined || !ID.test(id ?? "")) throw new Say(404, "missing");
    if (what === "draft" && req.method === "GET") return send(res, 200, model(req, u, await ask(req, `/api/drafts/${id}`, "draft")));
    if (what === "changed" && req.method === "GET") {
      const j = await ask(req, `/api/dashboards/${id}/changed?since=${encodeURIComponent(u.searchParams.get("since") ?? "")}`, "changed");
      return send(res, 200, { changed: j.changed === true, gone: j.gone === true, changedAt: j.changedAt ?? null });
    }
    if ((what === "again" || what === "file") && req.method === "POST") {
      // Only a page of ours can send JSON here, so another site can't make drafts in someone's name.
      if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) throw new Say(415, "odd");
      let b; try { b = JSON.parse(await read(req)); } catch { throw new Say(400, "odd"); }
      if (what === "file") {
        const r = await ask(req, `/api/drafts/${id}/file`, "file", { spec: b?.spec, format: b?.format ?? "pdf" });
        res.writeHead(200, { "content-type": r.headers.get("content-type") ?? "application/octet-stream", "content-disposition": r.headers.get("content-disposition") ?? "attachment", "cache-control": "no-store" });
        return res.end(Buffer.from(await r.arrayBuffer()));
      }
      const j = await ask(req, `/api/dashboards/${id}/draft`, "again", { state: b?.state ?? null, for: b?.for });
      // Only to Superset, wherever our settings say it is now: a report made before it moved still names its old address.
      if (!inSuperset(j.goTo)) throw new Say(502, "odd");
      return send(res, 200, { goTo: j.goTo });
    }
    throw new Say(404, "missing");
  } catch (e) {
    if (!(e instanceof Say)) console.error("superset:", e?.message);
    send(res, e.status ?? 500, { error: e instanceof Say ? e.message : WORDS.odd, code: e.code ?? "odd", ...(e.goTo ? { goTo: e.goTo } : {}) });
  }
}
