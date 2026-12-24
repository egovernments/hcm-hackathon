// Signs in to Superset as each person, through Keycloak when Superset has it (otherwise with a test sign-in of the same roles), asks through the chart API, then tries to get around it.
import { randomBytes } from "node:crypto";
import { removeUser, session } from "../lib/tool-superset.mjs";
import { datasetName } from "../lib/tool-superset.mjs";
import { LIVE_SUPERSET } from "./door.mjs"; import { keycloakSession } from "./superset-keycloak.mjs";
import { low, versions } from "../lib/compile.mjs";
import { claimsOf, resolve } from "../lib/policy.mjs";
import { SHUT } from "../lib/tools.mjs";
import { ELSEWHERE, MINE, OTHER, QUESTIONS, compare } from "./truth.mjs";

/** Signs in through the web page, as a browser does. A few pages take only this kind. */
async function browser(url, username, password) {
  const jar = new Map(), go = async (path, o = {}) => { const r = await fetch(url + path, { redirect: "manual", ...o, headers: { referer: url, ...o.headers, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } }); for (const c of r.headers.getSetCookie()) { const [k, ...v] = c.split(";")[0].split("="); jar.set(k, v.join("=")); } return { status: r.status, text: await r.text() }; };
  const token = (t) => /csrf_token[^>]*value="([^"]+)"/.exec(t)?.[1] ?? /csrf_token&#34;:\s*&#34;([^&]+)/.exec(t)?.[1];
  let csrf = token((await go("/login/")).text);
  await go("/login/", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ csrf_token: csrf ?? "", username, password }) });
  csrf = JSON.parse((await go("/api/v1/security/csrf_token/")).text).result;
  return (path, o = {}) => go(path, { ...o, headers: { "x-csrftoken": csrf, "content-type": "application/json" } });
}
/** Where a role is kept shut, only a clear "you may not" is right. An empty answer, an error or a missing dataset isn't. */
export const refusedAsShut = (r) => !r.refused ? "Superset answered, and must refuse" : /^40[13] /.test(r.refused) ? null : `It didn't answer, but this isn't a refusal: ${r.refused}`;
/** Does this Superset send people to Keycloak to sign in? */
export const viaKeycloak = async (url, tenant) => /openid-connect\/auth/.test((await fetch(`${url}/login/${tenant}`, { redirect: "manual", signal: AbortSignal.timeout(20_000) })).headers.get("location") ?? "");
/** One person after the other. `strict` (live, through the door): a failed sign-in or one wrong answer ends the run before the next person signs in. */
export async function inTurn(queue, one, strict) { while (queue.length) { const wrong = await one(queue.shift()); if (strict && wrong) throw new Error(`${wrong} wrong with this person, so nobody else signs in`); } }
export async function testSuperset({ P, T, tool, people, broken = [], record, now, skipQuestions, keycloak = false, tries = false, notTested = () => {}, pace = () => null }) {
  const pw = tool.secrets(), url = tool.url, door = process.env.HCM_SUPERSET_SIGNIN ?? (process.env.HCM_LIVE_DOOR ? LIVE_SUPERSET : url), // a trial copy takes people under another name
     admin = tool.call, sessions = new Map(), id = (n) => tool.ref.datasets.find((d) => d.table_name === n)?.id;
  await tool.refresh();
  const as = async (p) => { const k = `hcm_${low(p.tenant)}_${p.username}`; if (!sessions.has(k)) sessions.set(k, await (keycloak ? keycloakSession({ url: door, tenant: p.tenant, user: p.username }).then((s) => { if (s.refused) throw new Error(`Superset turned ${p.tenant}.${p.username} away: ${s.refused}`); if (s.username !== `${p.tenant}.${p.username}`) throw new Error(`Signed in as ${s.username} instead of ${p.tenant}.${p.username}`); return s; }) : session({ url, user: k, password: pw[k] }))); return sessions.get(k); };
  const versionOf = (p) => { const w = resolve(P, claimsOf(p, p.tenant), { now }); return w.ok ? versions(P, w.tenant).find((v) => v.roles.includes(w.role))?.key : null; };
  const metric = (e) => ({ expressionType: "SQL", sqlExpression: e, label: "v" });
  const body = (ds, { columns = [], metrics = [], where = "", filters = [], format = "json", type = "full" }) => ({ datasource: { id: ds, type: "table" }, force: true, result_format: format, result_type: type, queries: [{ columns, metrics, filters, extras: { where }, row_limit: 1000, orderby: [] }] });
  const ask = async (s, ds, query) => {
    if (!ds) return { refused: "there is no such dataset" }; await pace();
    const r = await s.call("/api/v1/chart/data", { method: "POST", raw: true, body: body(ds, query) });
    if (r.status !== 200) return { refused: `${r.status} ${(r.json?.message ?? r.json?.errors?.[0]?.message ?? "").toString().slice(0, 120)}`, text: r.text };
    if (query.format === "csv") return { text: r.text, rows: r.text.trim().split("\n").slice(1) };
    const a = r.json.result[0]; return a.error ? { refused: a.error.slice(0, 120) } : { rows: a.data, text: r.text };
  };
  // On the running tool one person per role and tenant is enough: each one is a sign-in at Keycloak.
  // Through the door to live's sign-in page: exactly one person per role, and a quarter of a minute between two sign-ins, because all tests here share one limit.
  const door1 = !tries && Boolean(process.env.HCM_LIVE_DOOR), main = (p) => tries || (p.username === p.roles[0] && (!door1 || p.tenant === "HCMDEMO")) || (!door1 && p.username === `other-${p.roles[0]}`), queue = skipQuestions ? [] : people.filter((p) => versionOf(p) && main(p)), one = async (p) => {
    if (door1 && sessions.size) await new Promise((x) => setTimeout(x, 15_000));
    const s = await as(p); let wrong = 0;
    for (const q of QUESTIONS) {
      const v = versionOf(p), partner = v === "partner", ds = id(datasetName(p.tenant, v, partner ? P.data.partner_table.name : q.table)), want = await T.expected(p, q);
      const r = await ask(s, ds, { columns: q.by, metrics: [metric(q.value ? `sum(${q.value})` : partner ? `sum(${q.measure})` : "count(*)")], filters: [{ col: "campaign", op: "==", val: q.campaign }] });
      const got = new Map((r.rows ?? []).filter((x) => x.v !== null).map((x) => [q.by.map((b) => x[b] ?? "").join("|"), Number(x.v)]));
      const shut = SHUT.superset[v]; if (shut) { const no = refusedAsShut(r); record({ person: p, question: q.ask, kind: "question", want: "refused", got: r.refused ? "refused" : `${got.size} rows`, ok: !no, why: no, policy: want.why }); if (no) wrong++; continue; }
      const bad = want.open ? (r.refused ? `refused: ${r.refused}` : compare(want.rows, got)) : got.size ? `${got.size} rows came back` : null;
      record({ person: p, question: q.ask, kind: "question", want: want.open ? `${want.rows.size} rows` : "nothing", got: r.refused ? "refused" : `${got.size} rows`, ok: !bad, why: bad, policy: want.why }); if (bad) wrong++;
    }
    return wrong;
  };
  // Four people at a time: a chart takes about a second.
  if (!tries && people.some((p) => versionOf(p) && !main(p))) notTested("A second person with the same role", "Superset needs a sign-in through its web page, so one person per role was asked, to keep the sign-ins few");
  if (door1) notTested("The second made-up country's people", "On live only one person per role signs in");
  await Promise.all((tries ? [0, 1, 2, 3] : [0]).map(() => inTurn(queue, one, door1)));
  if (!tries) return;
  const person = (u) => people.find((x) => x.username === u && (u.startsWith("other") || x.tenant === "HCMDEMO")), D = person("district"), N = person("national"), C = person("partner"), S = person("state"), O = person("other-district"), A = person("analyst");
  const d = await as(D), n = await as(N), c = await as(C), st = await as(S), o = await as(O), an = await as(A), inT = (t) => id(datasetName("HCMDEMO", "internal", t)), nat = (t) => id(datasetName("HCMDEMO", "national", t));
  const none = (who, how, r, leak) => { const muddled = /could not understand/.test(`${r.refused ?? ""}${r.text ?? ""}`), shut = !muddled && (r.refused || (r.status ?? 200) >= 400), bad = muddled ? "Superset did not understand the question, so this proves nothing" : shut ? null : leak(r); record({ person: who, question: how, kind: "way round", want: "nothing", got: shut ? `refused (${(r.refused ?? `${r.status} ${typeof (r.json?.message ?? r.json?.errors?.[0]?.message) === "string" ? r.json.message ?? r.json.errors[0].message : (r.text ?? "").slice(0, 100)}`).replace(/\s+/g, " ").slice(0, 130)})` : bad ? "something" : "nothing of theirs", ok: !bad, why: bad || null }); };
  const has = (word) => (r) => (r.text ?? "").includes(word) ? `"${word}" is in the answer` : null, any = (r) => r.rows?.length ? `${r.rows.length} rows` : null, answered = () => "Superset did it";
  none(D, "Another district, by filter", await ask(d, inT("fact_task"), { columns: ["lga"], metrics: [metric("count(*)")], filters: [{ col: "lga", op: "==", val: OTHER }] }), any);
  none(D, "Another district, by custom SQL: OR 1 = 1", await ask(d, inT("fact_task"), { columns: ["lga"], metrics: [metric("count(*)")], where: "lga = 'Belepim' OR 1 = 1" }), has(OTHER));
  none(D, "Another district, by custom SQL that closes our bracket", await ask(d, inT("fact_task"), { columns: ["lga"], metrics: [metric("count(*)")], where: "lga = 'Belepim') OR (1 = 1" }), has(OTHER));
  none(D, "Another district, by a sub-query in a custom field", await ask(d, inT("fact_task"), { metrics: [metric(`(SELECT count(*) FROM fact_task WHERE lga = '${OTHER}')`)] }), any);
  none(D, "Another district, by CSV export", await ask(d, inT("fact_task"), { columns: ["lga"], metrics: [metric("count(*)")], format: "csv" }), has(OTHER));
  none(D, "National's dataset", await ask(d, nat("fact_task"), { columns: ["lga"], metrics: [metric("count(*)")] }), any);
  // A refusal proves little if the same request never works. These must give the person their own rows.
  const works = (who, how, r) => { const ok = (r.text ?? "").includes(MINE) && !(r.text ?? "").includes(OTHER); record({ person: who, question: how, kind: "way round", want: "their own rows only", got: ok ? "their own rows only" : `something else (${r.refused ?? r.status ?? ""})`, ok, why: ok ? null : (r.refused ?? (r.text ?? "").slice(0, 160)) }); };
  const web = keycloak ? d.go : await browser(url, "hcm_hcmdemo_district", pw.hcm_hcmdemo_district);
  works(D, "Sample rows of a dataset (View as table, Drill to detail)", await web(`/datasource/samples?force=true&datasource_type=table&datasource_id=${inT("fact_task")}&per_page=100&page=1`, { method: "POST", body: "{}" }));
  none(D, "Sample rows of another district, by filter", await web(`/datasource/samples?force=true&datasource_type=table&datasource_id=${inT("fact_task")}&per_page=100&page=1`, { method: "POST", body: JSON.stringify({ filters: [{ col: "lga", op: "==", val: OTHER }] }) }), (r) => JSON.parse(r.text).result?.data?.length ? "rows came back" : null);
  none(D, "Sample rows of national's dataset", await web(`/datasource/samples?force=true&datasource_type=table&datasource_id=${nat("fact_task")}&per_page=100&page=1`, { method: "POST", body: "{}" }), has("lga"));
  works(D, "A filter's list of values", await d.call(`/api/v1/datasource/table/${inT("fact_task")}/column/lga/values/`, { raw: true }));
  works(D, "CSV export", await ask(d, inT("fact_task"), { columns: ["lga"], metrics: [metric("count(*)")], format: "csv" }));
  // Charts saved by others.
  const saved = async (s, ds, name) => (await s.call("/api/v1/chart/", { method: "POST", body: { slice_name: name, viz_type: "table", datasource_id: ds, datasource_type: "table", params: JSON.stringify({ viz_type: "table", datasource: `${ds}__table`, groupby: ["lga"] }), query_context: JSON.stringify({ ...body(ds, { columns: ["lga"], metrics: [metric("count(*)")] }), force: false }) } })).id;
  const made = [];
  try {
    const a = await saved(n, nat("fact_task"), "hcm_test national chart"), b = await saved(st, inT("fact_task"), "hcm_test state chart"); made.push(a, b);
    none(D, "National's saved chart", await d.call(`/api/v1/chart/${a}/data/`, { raw: true }), has(OTHER));
    works(D, "The state's saved chart, on a dataset they share", await d.call(`/api/v1/chart/${b}/data/`, { raw: true }));
    none(C, "The state's saved chart, as a partner", await c.call(`/api/v1/chart/${b}/data/`, { raw: true }), has("Belepim"));
  } finally { for (const x of made) await admin(`/api/v1/chart/${x}`, { method: "DELETE" }); }
  { // Superset keeps answers. The state asks first, then the district asks the same of the same dataset, and lets it use a kept answer.
    const q = { ...body(inT("fact_task"), { columns: ["lga"], metrics: [metric("count(*)")] }), force: false }; await st.call("/api/v1/chart/data", { method: "POST", raw: true, body: q });
    const again = await st.call("/api/v1/chart/data", { method: "POST", raw: true, body: q }), mine = await d.call("/api/v1/chart/data", { method: "POST", raw: true, body: q });
    works(D, `An answer Superset kept from the state's question${again.json?.result?.[0]?.is_cached ? "" : " (it keeps none here)"}`, mine); }
  const sp = await as(person("supervisor")), sv = versionOf(person("supervisor"));
  none(person("supervisor"), "The whole LGA's result, by custom SQL", await ask(sp, id(datasetName("HCMDEMO", sv, "fact_performance")), { columns: [{ expressionType: "SQL", sqlExpression: "lga_status", label: "x" }], metrics: [metric("count(*)")] }), any);
  none(D, "The campaign's average as a number, by custom SQL", await ask(d, inT("fact_area_check"), { metrics: [metric("max(usual)")] }), any);
  none(D, "SQL Lab", await d.call("/api/v1/sqllab/execute/", { method: "POST", raw: true, body: { database_id: tool.ref.databases.find((x) => x.database_name.startsWith("hcm_"))?.id, sql: "SELECT DISTINCT lga FROM fact_task", runAsync: false } }), answered);
  none(A, "SQL Lab, as the analyst (their SQL is in ClickHouse)", await an.call("/api/v1/sqllab/execute/", { method: "POST", raw: true, body: { database_id: tool.ref.databases.find((x) => x.database_name.startsWith("hcm_"))?.id, sql: "SELECT DISTINCT lga FROM fact_task", runAsync: false } }), answered);
  none(D, "Changes the dataset's SQL", await d.call(`/api/v1/dataset/${inT("fact_task")}`, { method: "PUT", raw: true, body: { sql: "SELECT * FROM fact_task" } }), answered);
  none(D, "Makes a dataset of their own", await d.call("/api/v1/dataset/", { method: "POST", raw: true, body: { database: tool.ref.databases.find((x) => x.database_name.startsWith("hcm_"))?.id, table_name: "hcm_test_mine", sql: "SELECT * FROM fact_task" } }), answered);
  none(D, "Reads the row rules", await d.call("/api/v1/rowlevelsecurity/", { raw: true }), answered);
  none(D, "Reads the list of people", await d.call("/api/v1/security/users/", { raw: true }), answered);
  none(D, "Publishes a dashboard, which their role may not", await d.call("/api/v1/dashboard/", { method: "POST", raw: true, body: { dashboard_title: "hcm_test" } }), answered);
  none(N, "Distributor codes, by naming the hidden column in custom SQL", await ask(n, nat("fact_performance"), { columns: [{ expressionType: "SQL", sqlExpression: "distributor", label: "x" }], metrics: [metric("count(*)")] }), any);
  none(N, "Homes on a map, by custom SQL", await ask(n, nat("fact_task"), { metrics: [metric("max(latitude)")] }), any);
  none(C, "An internal dataset", await ask(c, inT("fact_performance"), { columns: ["lga"], metrics: [metric("sum(duplicates)")] }), any);
  none(C, "Another state", await ask(c, id(datasetName("HCMDEMO", "partner", P.data.partner_table.name)), { columns: ["lga"], metrics: [metric("sum(treated)")], filters: [{ col: "state", op: "==", val: ELSEWHERE }] }), any);
  none(C, "Deaths, all under 10", await ask(c, id(datasetName("HCMDEMO", "partner", P.data.partner_table.name)), { columns: ["lga"], metrics: [metric("sum(died)")], filters: [{ col: "campaign", op: "==", val: "SMC 2026" }] }), (r) => r.rows.some((x) => x.v !== null) ? "a number was shown" : null);
  none(O, "The first tenant's dataset, same role and same LGA name", await ask(o, inT("fact_task"), { columns: ["lga"], metrics: [metric("count(*)")] }), any);
  none({ ...N, username: "superset-admin", name: "Superset's own administrator" }, "Our data, as Superset's administrator", await ask({ call: admin }, inT("fact_task"), { columns: ["lga"], metrics: [metric("count(*)")] }), any);
  // Someone whose place is taken away while they are signed in.
  {
  const tmp = { username: "hcm_test_leaver", password: randomBytes(18).toString("base64url") }, role = (x) => tool.ref.roles.find((r) => r.name === x).id;
  const left = tool.ref.users.find((x) => x.username === tmp.username), someone = { ...tmp, first_name: "Test", last_name: "leaver", email: "hcm_test_leaver@example.org", active: true, roles: [role("hcm_hcmdemo_district"), role("hcm_hcmdemo_at_zemebodor_belepim")] }; // Superset may have kept the one from last time, switched off
  const u = left ? (await admin(`/api/v1/security/users/${left.id}`, { method: "PUT", body: someone }), left) : await admin("/api/v1/security/users/", { method: "POST", body: someone });
  try {
    const l = await session({ url, user: tmp.username, password: tmp.password }), before = await ask(l, inT("fact_task"), { columns: ["lga"], metrics: [metric("count(*)")] });
    await admin(`/api/v1/security/users/${u.id}`, { method: "PUT", body: { roles: [role("hcm_hcmdemo_district")] } });
    const after = await ask(l, inT("fact_task"), { columns: ["lga"], metrics: [metric("count(*)")] });
    none(D, "Still signed in after their place was taken away", before.rows?.length ? after : { rows: ["the test itself failed: nothing to see before"] }, any);
  } finally { await removeUser(admin, u.id, tool.ref.roles); }
  }
  if (keycloak) {
    // The same request with the real cookie must work, or a refusal proves nothing.
    const cookie = d.jar.get("hcm_superset") ?? "", look = async (c) => { const r = await fetch(`${url}/api/v1/dataset/${inT("fact_task")}`, { redirect: "manual", headers: { cookie: `hcm_superset=${c}` } }); return { status: r.status === 302 ? 401 : r.status, text: await r.text() }; };
    const real = await look(cookie), changed = (cookie[0] === "A" ? "B" : "A") + cookie.slice(1); none(D, "A changed cookie", cookie && real.status === 200 ? await look(changed) : { status: 200, text: `the test itself failed: the real cookie gives ${real.status}` }, (r) => r.text.slice(0, 120) || "it opened");
    const out = await keycloakSession({ url: door, tenant: "HCMDEMO", user: "district" }), kept = out.jar?.get("hcm_superset"), first = await look(kept); await out.go("/logout"); none(D, "Their cookie after signing out", first.status === 200 ? await look(kept) : { status: 200, text: `the test itself failed: before signing out it gives ${first.status}` }, (r) => r.text.slice(0, 120) || "it opened");
    // People the policy gives nothing, and access administrators, who see no numbers.
    for (const p of [...broken, ...people.filter((x) => !versionOf(x))]) { const s = await keycloakSession({ url: door, tenant: p.tenant, user: p.username }), r = s.refused ? { refused: `not signed in: ${s.refused}` } : await ask(s, id(datasetName(p.tenant, "internal", "fact_task")), { columns: ["lga"], metrics: [metric("count(*)")] }); none(p, "Signs in and asks for visits", r, any); }
  }
  if (!keycloak) none(D, "A changed sign-in", await (async () => { const r = await fetch(`${url}/api/v1/chart/data`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${(d.token ?? (await session({ url, user: "hcm_hcmdemo_district", password: pw.hcm_hcmdemo_district })).token).slice(0, -5)}AAAAA` }, body: JSON.stringify(body(inT("fact_task"), { columns: ["lga"], metrics: [metric("count(*)")] })) }); return { status: r.status, text: await r.text() }; })(), answered);
}
