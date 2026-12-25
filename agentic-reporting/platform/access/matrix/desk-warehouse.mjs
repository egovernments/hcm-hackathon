// The rights test for "Contact the warehouse" within a call: only the officer, only after a yes to the very question that was read, and never twice by a second click.
//   TRIAL_ID=…/identity KEYCLOAK=http://… WITNESS=…/witness.jsonl DESKLOG=…log ENGINE=http://127.0.0.1:PORT LOG=…/log.db node matrix/desk-warehouse.mjs http://127.0.0.1:PORT
// Only for a copy with real trial sign-ins, by typing. WITNESS: what goes into each turn, written down by the copy. Prints counts, never what somebody said.
import { execFileSync } from "node:child_process";
import http from "node:http";
import { DatabaseSync } from "node:sqlite";

const [AT] = process.argv.slice(2), { TRIAL_ID: ID, KEYCLOAK, WITNESS, DESKLOG } = process.env, HOST = "call.trial.test", SIGN = "signin.trial.test";
if (!/^http:\/\/127\.0\.0\.1:18\d{3}$/.test(AT ?? "") || !ID || !KEYCLOAK || !WITNESS || !DESKLOG) { console.error("Say a copy's address, TRIAL_ID, KEYCLOAK, WITNESS and DESKLOG."); process.exit(2); }
let right = 0, bad = 0; const open = [], run = Date.now().toString(36), nap = (ms) => new Promise((f) => setTimeout(f, ms));
const say = (ok, who, what, why = "") => { if (ok) right++; else { bad++; console.log(`WRONG  ${who}: ${what}${why ? ` (${why})` : ""}`); } };

/** One request as the browser would send it, to the address the name stands for on this machine. */
const send = (url, { method = "GET", headers = {}, body } = {}) => new Promise((ok, no) => {
  const u = new URL(url), to = new URL(u.hostname === SIGN ? KEYCLOAK : AT), r = http.request({ host: to.hostname, port: to.port, method, path: u.pathname + u.search, timeout: 20_000, headers: { host: u.hostname, "x-forwarded-proto": "https", "x-forwarded-host": u.hostname, "x-forwarded-port": "443", ...headers, ...(body !== undefined && { "content-length": Buffer.byteLength(body) }) } }, (a) => { let t = ""; a.on("data", (b) => { t += b; }); a.on("end", () => { let json = null; try { json = JSON.parse(t); } catch { /* a page */ } ok({ status: a.statusCode, headers: a.headers, text: t, json }); }); });
  r.on("timeout", () => r.destroy(new Error("no answer"))); r.on("error", no); r.end(body);
});
class Browser {
  jar = { [HOST]: {}, [SIGN]: {} };
  async go(url, o = {}) {
    const h = new URL(url).hostname, c = Object.entries(this.jar[h] ?? {}).map(([k, v]) => `${k}=${v}`).join("; "), r = await send(url, { ...o, headers: { ...(c && { cookie: c }), ...o.headers } });
    for (const s of r.headers["set-cookie"] ?? []) { const [, k, v] = /^([^=]+)=([^;]*)/.exec(s); if (!v || /max-age=0/i.test(s)) delete this.jar[h][k]; else this.jar[h][k] = v; }
    if ([301, 302, 303].includes(r.status)) { const next = new URL(r.headers.location, url); if (![HOST, SIGN].includes(next.hostname)) throw new Error("led elsewhere"); return this.go(next.href); } return { ...r, url };
  }
  async signIn(u) {
    const page = await this.go(`https://${HOST}/auth/login?next=/`), form = /<form[^>]*action="([^"]+)"/.exec(page.text)?.[1]?.replaceAll("&amp;", "&"); if (!form) throw new Error(`no form (${page.status})`);
    await this.go(form, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ username: u, password: execFileSync(ID, ["password", "HCMDEMO", u], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim() }).toString() }); return this;
  }
  api(path, body) { return this.go(`https://${HOST}${path}`, body && { method: "POST", headers: { "content-type": "application/json", origin: `https://${HOST}` }, body: JSON.stringify(body) }); }
}
const PEOPLE = ["supervisor", "district", "state", "national", "partner", "admin"], on = {}, L = "Zemebodor/Belepim";
for (const u of PEOPLE) { on[u] = await new Browser().signIn(u); const d = (await on[u].api("/api/desk")).json; if (!d?.me && !["partner", "admin"].includes(u)) { console.error(`${u} couldn't sign in.`); process.exit(2); } }

const { ENGINE, LOG } = process.env, B = `${L}/Brueboxa`, T = `${L}/Triavizu`; if (!/^http:\/\/127\.0\.0\.1:18\d{3}$/.test(ENGINE ?? "") || !LOG) { console.error("Say ENGINE and LOG."); process.exit(2); }
const token = execFileSync(ID, ["token", "HCMDEMO", "district"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(), eng = async (path, body) => { const r = await fetch(ENGINE + path, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }); return r.json(); };
const asked = (place) => { const db = new DatabaseSync(LOG, { readOnly: true }); try { return db.prepare("SELECT body FROM events ORDER BY seq DESC LIMIT 1500").all().map((x) => JSON.parse(x.body)).filter((e) => e.place === place && e.type === "warehouse.wanted").length; } finally { db.close(); } };
const begin = async (u, body) => on[u].api("/api/calls", { typing: true, told: true, ...body }), view = async (u, path) => (await on[u].api(`${path}/now`)).json?.now, until = async (u, path, ok, ms = 12_000) => { let v; for (const end = Date.now() + ms; Date.now() < end;) { v = await view(u, path); if (v && ok(v)) return v; await nap(60); } return v; };

// ---- 1. who may
for (const u of PEOPLE) { const r = await begin(u, { about: "warehouse", place: T }); if (u === "district") { say(r.status === 201, u, "may begin a call about the warehouse", `answer ${r.status}`); await on[u].api(`/api/calls/${r.json.call}`, { do: "hang_up" }); } else say([401, 403].includes(r.status), u, "can't begin a call about the warehouse", `answer ${r.status}`); }
{ const r = await on.district.api("/api/calls", { about: "warehouse", place: T, typing: true }); say(r.status === 409 && r.json?.error?.code === "told", "district", "not before the page has said that a model reads", `answer ${r.status}`); }
for (const u of ["supervisor", "state"]) { const r = await begin(u, { place: u === "state" ? "Zemebodor" : T }); if (r.status !== 201) { open.push(`${u} pressing the button within a call (answer ${r.status})`); continue; } const path = `/api/calls/${r.json.call}`; await nap(1500); const x = await on[u].api(path, { do: "warehouse", text: T }), v = await view(u, path); say(x.status === 409 && !v?.may_ask && !v?.warehouse, u, "the button does nothing within their call", `answer ${x.status}`); await on[u].api(path, { do: "hang_up" }); }
{ const r = await begin("district", { about: "warehouse", place: "Zemebodor/Bruenda/Galolumi" }); if (r.status === 201) { const path = `/api/calls/${r.json.call}`, v = await until("district", path, (x) => x.warehouse); say(v?.warehouse?.step === "place" && !v.warehouse.places.some((p) => !p.startsWith(`${L}/`)), "district", "another district isn't taken; only their own places are offered"); await on.district.api(path, { do: "warehouse", text: "Zemebodor/Bruenda/Galolumi" }); await nap(500); say((await view("district", path)).warehouse.step === "place", "district", "nor as an answer"); await on.district.api(path, { do: "hang_up" }); } else say([403, 404].includes(r.status), "district", "another district isn't taken", `answer ${r.status}`); }

// ---- 2. one yes answers one question
/** A call about a place, up to the question. */
const upTo = async (place) => { const r = await begin("district", { about: "warehouse", place }), path = `/api/calls/${r.json.call}`; return { path, v: await until("district", path, (x) => x.warehouse?.step === "yes" || x.warehouse?.step === "over") }; };
{ const had = asked(B), { path, v } = await upTo(B); say(v.warehouse.step === "yes", "district", "is asked first"); await on.district.api(path, { do: "hang_up" }); await nap(1500); say(asked(B) === had, "district", "hanging up without a yes asks nobody"); }
// The state of things changes between the question and the yes: somebody has asked already. Two quick clicks may not stand for the new question too.
const Z = `${L}/Belozu`, theirs = execFileSync(ID, ["token", "HCMDEMO", "supervisor-belozu"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
await fetch(`${ENGINE}/api/capture`, { method: "POST", headers: { authorization: `Bearer ${theirs}`, "content-type": "application/json" }, body: JSON.stringify({ channel: "call", place: Z, key: `dw-${run}-short`, text: "The malaria tablets are used up in Belozu.", confirmed: true, kind: "shortage" }) }); await nap(8000);
for (const [gap, what] of [[0, "old"], [40, "old"], [120, "old"], [250, "old"], [120, "none"]]) {
  const { path, v: first } = await upTo(Z), q = await eng("/api/warehouse/check", { place: Z }); if (first?.warehouse?.step !== "yes" || q.yes !== "own") { open.push(`quick clicks ${gap} ms apart (${first?.warehouse?.step}, ${q.state ?? q.error?.code}, ${q.yes})`); await on.district.api(path, { do: "hang_up" }); continue; }
  const other = await eng("/api/warehouse", { place: Z, key: `dw-${run}-other-${gap}-${what}`, by: "button", contents_hash: q.contents_hash, ...(q.state === "already" && { again: true }) }); await nap(400); const had = asked(Z), ref = what === "old" ? first.warehouse.ref : undefined;
  const clicks = []; for (let i = 0; i < 6; i++) { clicks.push(on.district.api(path, { do: "yes", ...(ref !== undefined && { text: ref }) }).catch(() => null)); await nap(gap); } await Promise.all(clicks); await nap(2500);
  const v = await view("district", path), more = asked(Z) - had; console.log(`note  six clicks ${gap} ms apart: before ${q.state}, other ${other.state ?? other.error?.code}, step ${v?.warehouse?.step}, new requests ${more}`);
  say(other.state !== undefined, "district", "the request made elsewhere went through, so the counter has something to see"); say(more === 0, "district", `clicks ${gap} ms apart (${what} question named) don't confirm a second question nobody has read`, `${more} new`); await on.district.api(path, { do: "hang_up" }); await nap(500);
}
// And the counter isn't blind: a yes to the question that is really open is exactly one request, however often it is clicked.
{ const { path, v } = await upTo(Z), had = asked(Z), ref = v?.warehouse?.ref; if (v?.warehouse?.step !== "yes") open.push(`one right yes (${v?.warehouse?.step})`); else { for (let i = 0; i < 3; i++) await on.district.api(path, { do: "yes", ...(ref && { text: ref }) }); await nap(2500); say(asked(Z) === had + 1, "district", "a yes to the open question is exactly one request", `${asked(Z) - had}`); } await on.district.api(path, { do: "hang_up" }); }
for (const x of open) console.log(`not tested  ${x}`); console.log(`\n${right} right, ${bad} wrong`); process.exit(bad ? 1 : 0);
