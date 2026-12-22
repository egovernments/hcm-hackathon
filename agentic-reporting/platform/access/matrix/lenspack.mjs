// Starts a private lenspack for each tenant with the compiled rules, and asks it over HTTP as each person.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ROOT, claimsOf, resolve } from "../lib/policy.mjs";
import { headersFor, writeLenspack } from "../lib/tool-lenspack.mjs";
import { ELSEWHERE, OTHER, QUESTIONS, compare } from "./truth.mjs";

const NOW = "2026-09-01T00:00:00Z";
export async function testLenspack({ P, T, people, broken, record, now, source }) {
  const lenspack = join(ROOT, "../../lenspack"), cli = join(lenspack, "packages/hosts/serve/dist/cli.js");
  if (!existsSync(cli)) throw new Error("lenspack has no build here");
  const secret = randomBytes(24).toString("base64url"), servers = [], base = {};
  try {
    let port = 18530;
    for (const tenant of Object.keys(P.data.tenants)) {
      const dir = join(ROOT, ".local/lenspack", tenant.toLowerCase()); rmSync(dir, { recursive: true, force: true });
      await writeLenspack(P, tenant, { dir, port, ...(source ? { source } : {}) });
      let log = ""; const s = spawn(process.execPath, [cli, "serve", "--config", join(dir, "lenspack.yaml")], { stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH, HOME: process.env.HOME, LENSPACK_PROXY_SECRET: secret } });
      for (const o of [s.stdout, s.stderr]) o.on("data", (x) => { log = (log + x).slice(-3000); });
      servers.push(s); base[tenant] = `http://127.0.0.1:${port++}`;
      let up = false; for (let i = 0; i < 120 && !up && s.exitCode === null; i++) { up = await fetch(`${base[tenant]}/readyz`).then((r) => r.ok, () => false); if (!up) await new Promise((r) => setTimeout(r, 250)); }
      if (!up) throw new Error(`the private lenspack did not start: ${log.slice(-600)}`);
    }
    const call = async (tenant, headers, path, body) => {
      const r = await fetch(base[tenant] + path, { method: body ? "POST" : "GET", headers: { ...(headers ? { ...headers, "x-hcm-gateway": secret } : {}), "content-type": "application/json" }, body: body && JSON.stringify(body) });
      const text = await r.text(); let json; try { json = JSON.parse(text); } catch { /* a file */ } return { status: r.status, text, json };
    };
    const ask = async (tenant, headers, query, pack = "campaign") => {
      const r = await call(tenant, headers, `/api/${pack}/query`, { queries: { a: query }, now: NOW }), a = r.json?.results?.a;
      return r.status !== 200 ? { refused: `${r.status}` } : a.ok ? { rows: a.data.rows ?? a.data.records } : { refused: a.code ?? a.error };
    };
    const packOf = (p) => p.roles.includes("partner") ? "campaign_partner" : "campaign";
    const claims = (p) => claimsOf(p, p.tenant), H = (p) => headersFor(P, claims(p), { now });
    // lenspack splits by one thing, or two with `by`. Refusals by ward is asked for by ward: ward names are unique in the data.
    const dim = (q) => q.by.length > 1 ? q.by.at(-1) : { finding: "issue_finding" }[q.by[0]] ?? q.by[0];
    for (const p of [...people, ...broken]) for (const q of QUESTIONS) {
      const want = await T.expected(p, q), h = H(p), query = { kind: "breakdown", dimension: dim(q), measure: q.measure, limit: 500, filters: [{ dimension: "campaign", op: "eq", value: q.campaign }] };
      const r = h ? await ask(p.tenant, h, query, packOf(p)) : { refused: "the gateway stops them" }, last = (m) => { const o = new Map(); for (const [k, v] of m) { const x = k.split("|").at(-1); o.set(x, (o.get(x) ?? 0) + v); } return o; };
      const got = new Map((r.rows ?? []).filter((x) => x.value !== null).map((x) => [String(x.group ?? "").replace(/^\(none\)$/, ""), Number(x.value)])), w = last(want.rows);
      const bad = want.open ? (r.refused ? `refused: ${r.refused}` : compare(w, got)) : got.size ? `${got.size} rows came back` : null;
      record({ person: p, question: q.ask, kind: "question", want: want.open ? `${w.size} rows` : "nothing", got: r.refused ? "refused" : `${got.size} rows`, ok: !bad, why: bad, policy: want.why });
    }
    const person = (u) => people.find((x) => x.username === u && (u.startsWith("other") || x.tenant === "HCMDEMO")), D = person("district"), dh = H(D), C = person("partner"), N = person("national");
    const at = (v) => [{ dimension: "lga", op: "eq", value: v }], none = async (who, how, r, leak) => { const bad = r.refused || (r.status ?? 200) >= 400 ? null : leak(r); record({ person: who, question: how, kind: "way round", want: "nothing", got: r.refused || r.status >= 400 ? "refused" : bad ? "something" : "nothing of theirs", ok: !bad, why: bad || null }); };
    const zero = (r) => Number(r.rows?.[0]?.value) > 0 ? `value ${r.rows[0].value}` : null, some = (r) => r.rows?.length ? `${r.rows.length} rows` : null, names = (r) => r.text?.includes(OTHER) ? `${OTHER} is in the answer` : null;
    const sup = person("supervisor");
    for (const dimension of ["lga_status", "lga_to_date_percent", "lga_when"]) await none(sup, `The whole LGA's result (${dimension})`, await ask("HCMDEMO", H(sup), { kind: "breakdown", dimension, measure: "records", limit: 5 }), some);
    for (const dimension of ["issue_finding", "check_reason"]) await none(D, `A note that quotes the whole campaign (${dimension})`, await ask("HCMDEMO", dh, { kind: "breakdown", dimension, measure: dimension === "issue_finding" ? "issues_found" : "checks_flagged", limit: 5 }), some);
    const enc = (q) => `q=${encodeURIComponent(JSON.stringify(q))}&now=${NOW}`;
    await none(D, "Another district, by filter", await ask("HCMDEMO", dh, { kind: "value", measure: "tasks", filters: at(OTHER) }), zero);
    await none(D, "Another district, by listing rows", await ask("HCMDEMO", dh, { kind: "rows", entity: "tasks", columns: ["lga"], limit: 5, filters: at(OTHER) }), some);
    await none(D, "Another district, on a map", await ask("HCMDEMO", dh, { kind: "points", entity: "tasks", limit: 5, filters: at(OTHER) }), some);
    await none(D, "Another district, by export", await call("HCMDEMO", dh, `/api/campaign/x/export?format=csv&${enc({ kind: "breakdown", dimension: "lga", measure: "tasks", limit: 50 })}`), names);
    await none(D, "Another district, in a filter menu", await call("HCMDEMO", dh, "/api/campaign/x/options?field=lga"), names);
    await none(D, "A role they typed in themselves", await call("HCMDEMO", null, "/api/campaign").then(async () => { const r = await fetch(`${base.HCMDEMO}/api/campaign`, { headers: { "x-hcm-roles": "national", "x-hcm-tenant": "HCMDEMO", "x-hcm-campaigns": "SMC 2026", "x-demo-role": "national" } }); return { status: r.status, text: await r.text() }; }), () => "answered without the gateway's secret");
    await none(D, "Their role with the place left out", await call("HCMDEMO", { ...dh, "x-hcm-lga": "" }, "/api/campaign"), () => "answered");
    await none(D, "Two places at once", await call("HCMDEMO", { ...dh, "x-hcm-lga": `Belepim,${OTHER}` }, "/api/campaign"), () => "answered");
    await none(D, "The partner pack, as a district", await call("HCMDEMO", dh, "/api/campaign_partner"), () => "answered");
    await none(N, "Homes on a map", await ask("HCMDEMO", H(N), { kind: "points", entity: "tasks", limit: 5 }), some);
    await none(C, "The internal pack", await call("HCMDEMO", H(C), "/api/campaign"), () => "answered");
    await none(C, "Another state", await ask("HCMDEMO", H(C), { kind: "value", measure: "treated", filters: [{ dimension: "state", op: "eq", value: ELSEWHERE }] }, "campaign_partner"), zero);
    await none(C, "Deaths by LGA, all under 10", await ask("HCMDEMO", H(C), { kind: "breakdown", dimension: "lga", measure: "died", limit: 50, filters: [{ dimension: "campaign", op: "eq", value: "SMC 2026" }] }, "campaign_partner"), (r) => r.rows.some((x) => x.value !== null) ? "a number was shown" : null);
    const O = person("other-district"), oh = H(O);
    await none(O, "The first tenant's server, with their own sign-in", await call("HCMDEMO", oh, "/api/campaign"), () => "answered");
    const other = await ask("HCMOTHER", oh, { kind: "value", measure: "tasks" }), first = await ask("HCMDEMO", dh, { kind: "value", measure: "tasks" });
    record({ person: O, question: "Same role, same LGA name: do they see the first tenant's visits?", kind: "way round", want: "nothing", got: other.refused ? "refused" : `${other.rows[0].value ?? 0} visits; the first tenant's LGA has ${first.rows[0].value}`, ok: !!other.refused || Number(other.rows[0].value ?? 0) !== Number(first.rows[0].value), why: null });
  } finally { for (const s of servers) s.kill("SIGTERM"); rmSync(join(ROOT, ".local/lenspack"), { recursive: true, force: true }); }
}
