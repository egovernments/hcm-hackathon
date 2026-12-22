// The full walk, as three people in a real browser: sign in to v1, open a report, ask the chat, open Superset, make a report there, sign out everywhere.
// Every step is tried even when an earlier one failed, so the table at the end says which parts work today.
//
//   node platform/identity/test/walk.mjs            about 15 minutes: 10 of them wait for old sign-ins to run out
//   QUICK=1 …     skips that wait          NOCHAT=1 …   skips the chat, which costs a little money for each question
//   PEOPLE=district,partner …               APP=… SUPERSET=…   other addresses
//   MAP="MAP 127.0.0.1:8518 127.0.0.1:18599" …   the browser uses a trial copy in place of the real one
// It saves nothing. It leaves drafts, which the bridge deletes after a week, and a Superset account for each person.
import { mkdirSync } from "node:fs";
import { launch } from "../../../ui/app/test/browser.mjs";
import { createRequire } from "node:module";
import { identity } from "../lib/node/test/browser.mjs";

const H = "http://127.0.0.1", APP = process.env.APP ?? `${process.env.APP_URL ?? "http://127.0.0.1:8518"}`, SS = process.env.SUPERSET ?? `${process.env.SUPERSET_URL ?? "http://127.0.0.1:8517"}`, BRIDGE = process.env.BRIDGE ?? `${process.env.BRIDGE_URL ?? "http://127.0.0.1:8521"}`, T = "HCMDEMO";
const AREAS = { national: "*", state: "Zemebodor", district: "Zemebodor|Belepim", partner: "Zemebodor", analyst: "Zemebodor" }, OUT = process.env.OUT ?? new URL("../state/walk/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const people = (process.env.PEOPLE ?? "district,partner,national").split(","), table = new Map(), detail = [];
const note = (step, who, ok, why = "") => { if (!table.has(step)) table.set(step, {}); table.get(step)[who] = ok; console.log(`${ok === null ? "skip" : ok ? "ok  " : "FAIL"} ${who}: ${step}${ok ? "" : why && ` (${why})`}`); if (ok === false) detail.push(`${who}: ${step}: ${why}`); };

async function start() {
  if (!process.env.MAP) return launch();
  const { chromium } = createRequire(new URL("../../../lenspack/package.json", import.meta.url))("playwright"), real = chromium.launch.bind(chromium);
  chromium.launch = (o) => real({ ...o, args: [...(o?.args ?? []), `--host-resolver-rules=${process.env.MAP}`] }); return launch();
}
const need = (x, why) => { if (!x) throw new Error(why); return x; };

async function walk(b, u) {
  const x = await b.newContext({ viewport: { width: 1360, height: 900 } }), p = await x.newPage(); p.setDefaultTimeout(20_000);
  const area = AREAS[u], [state, lga] = area === "*" ? [] : area.split("|"), kept = { x, p, u, draft: null };
  const step = async (name, f) => { try { await f(); note(name, u, true); return true; } catch (e) { note(name, u, false, String(e.message).split("\n")[0].slice(0, 220)); await p.screenshot({ path: `${OUT}${u}-${table.size}.png` }).catch(() => {}); return false; } };
  const json = (url) => p.evaluate(async (w) => { const r = await fetch(w); return { status: r.status, body: await r.json().catch(() => null) }; }, url);
  const askedForPassword = () => p.locator("#kc-login").count();

  // Without a real sign-in, what follows in v1 would only show that the demo role switch works. That is no pass.
  const real = () => need(kept.signed, "only works as a demo person");
  kept.signed = await step("signs in to v1 with Keycloak", async () => {
    await p.goto(`${APP}/auth/login?tenant=${T}`); need(await askedForPassword(), "v1 has no Keycloak sign-in yet");
    await p.fill("#username", u); await p.fill("#password", identity("password", T, u)); await p.click("#kc-login"); await p.waitForURL((w) => w.href.startsWith(APP));
    const me = await json("/auth/me"); need(me.body?.person?.id === `${T}.${u}`, `v1 answers ${me.status}`);
  });
  await step("v1 passes on who asks: same role and area in the share service", async () => {
    await p.goto(APP); const { status, body } = await json("/share/me"); need(body?.me, `the share service answers ${status}`);
    need(body.me.role === u && body.me.area.code === area && body.me.id.startsWith(`${T}:`), `it sees ${body.me.role}, ${body.me.area.code}, ${body.me.id.slice(0, 12)}`);
  });
  await step("opens a report, and its figures load", async () => { real();
    await p.goto(`${APP}/#/reports`); await p.getByText("Use this report").first().click(); await p.locator(".editor .sec").first().waitFor();
    await p.waitForFunction(() => !document.querySelector(".editor .skeleton, .editor .stale"), null, { timeout: 40_000 });
  });
  await step("can't get another area's numbers by asking v1 directly", async () => {
    if (!state) return;
    const [dim, mine] = lga ? ["lga", lga] : ["state", state];
    for (const [url, rows] of [["/studio/data?q=", (d) => d.rows?.map((r) => r[0])], ["/guide/q?q=", (d) => (d.t?.rows ?? d.t ?? []).map?.((r) => (Array.isArray(r) ? r[0] : r.group ?? r.key ?? r.name))]]) {
      const d = await json(url + encodeURIComponent(JSON.stringify({ kind: "breakdown", measure: "tasks", dimension: dim, limit: 50 }))), seen = rows(d.body ?? {}) ?? [];
      if (d.body?.ok === false || d.status >= 400) continue; // refused outright is fine
      need(!seen.some((s) => s && s !== mine && !/^(LGA|State|District)\b/.test(s)), `${url.split("?")[0]} gave ${seen.length} places: ${seen.slice(0, 3).join(", ")}…`);
    }
  });
  await step("reads a report on the reading page, for their own area", async () => { real();
    const r = await p.goto(`${APP}/r/`), t = await p.innerText("body"); need(r.ok(), `it answers ${r.status()}`);
    need(area === "*" ? /all areas|whole campaign|Demo Country/i.test(t) : t.includes(lga ?? state), `the page doesn't name ${lga ?? state ?? "the whole campaign"}: ${t.replace(/\s+/g, " ").slice(0, 120)}`);
    need(!/\bas=/.test(p.url()), "the address still carries a demo person");
  });
  if (process.env.NOCHAT) note("asks the chat, and gets an answer", u, null);
  else await step("asks the chat, and gets an answer", async () => {
    await p.goto(APP); const st = await json("/chat/status"); need(st.body?.on, st.body?.message ?? st.body?.error?.message ?? `the chat answers ${st.status}`);
    need(st.body.me?.role === u && !st.body.simulated, "the chat doesn't know the real person");
    await p.locator(".ch-launch").click(); await p.locator(".ch-box textarea").fill("Did we reach our target?"); await p.locator(".ch-box textarea").press("Enter");
    await p.locator(".ch-turn").first().waitFor(); await p.waitForFunction(() => document.querySelector(".ch-log")?.getAttribute("aria-busy") === "false" && document.querySelector(".ch-turn"), null, { timeout: 180_000 });
    const t = (await p.locator(".ch-turn").last().innerText()).replace("Did we reach our target?", "").trim(); need(/\d/.test(t), `no figure in the answer: ${t.slice(0, 160)}`);
  });
  await step("opens Superset without a password, as the same person", async () => {
    await p.goto(`${SS}/login/${T}`); await p.waitForLoadState("networkidle").catch(() => {}); need(!(await askedForPassword()), "Keycloak asked for the password again");
    const r = await p.request.get(`${SS}/api/v1/me/`), me = r.ok() ? (await r.json()).result : null; need(me?.username === `${T}.${u}`, me ? `Superset says ${me.username}` : `Superset answers ${r.status()}; its sign-in may not be switched yet`);
  });
  await step("sees a dashboard there, and its charts draw", async () => {
    const r = await p.request.get(`${SS}/api/v1/dashboard/`), list = r.ok() ? (await r.json()).result : []; need(list.length, r.ok() ? "Superset shows them no dashboard. They may be unpublished drafts, or not shared with this role" : `Superset answers ${r.status()}`);
    await p.goto(`${SS}${list[0].url}`); await p.locator('[data-test="grid-content"], .grid-container').first().waitFor(); await p.waitForTimeout(8000);
    const bad = await p.locator('[data-test="chart-container"] [role="alert"], .chart-container .ant-alert-error').count(), all = await p.locator(".dashboard-component-chart-holder").count(); need(all, "no charts on it"); need(!bad, `${bad} charts show an error`);
  });
  await step("makes a report from it, and lands in v1 as the same person", async () => {
    const button = p.getByRole("button", { name: /Make a report/ }).or(p.getByRole("link", { name: /Make a report/ })).or(p.getByText("Make a report", { exact: true })).first(); if (u === "partner") return need(!(await button.count()), "partners must not get this button"); // decided by the bridge owner
    need(await button.count(), "there is no “Make a report” button here");
    await button.click(); const first = p.getByRole("menuitem", { name: "Edit first" }); if (await first.waitFor({ timeout: 3000 }).then(() => true, () => false)) await first.click(); await p.waitForURL((w) => w.href.startsWith(APP), { timeout: 90_000 }); await p.locator(".editor .sec").first().waitFor({ timeout: 60_000 }); kept.ticket = (await x.cookies()).find((c) => c.name === "hack_bridge"); kept.draft = /draft=([\w.-]+)/.exec(p.url())?.[1] ?? true;
    const me = await json("/share/me"); need(me.body?.me?.id?.startsWith(`${T}:`) && me.body.me.role === u, "v1 now shows somebody else");
  });
  return kept;
}

async function signOut({ x, p, u, signed }) {
  const step = async (name, f) => { try { await f(); note(name, u, true); } catch (e) { note(name, u, false, String(e.message).split("\n")[0].slice(0, 200)); } };
  await step("signs out of v1", async () => { need(signed, "they never signed in"); const r = await p.goto(`${APP}/auth/logout`); await p.waitForLoadState("networkidle").catch(() => {}); await p.goto(APP); const me = await p.evaluate(async () => { const r = await fetch("/auth/me"); return r.status === 401 || (await r.json()).person === null; }); need(r && me, "v1 still knows them after signing out"); });
  await step("Keycloak has forgotten them: the next tool asks for the password", async () => { need(signed, "they never signed in"); const q = await x.newPage(); try { await q.goto(`${process.env.IDENTITY_URL ?? "http://127.0.0.1:8520"}/realms/${T}/protocol/openid-connect/auth?${new URLSearchParams({ client_id: "sql", response_type: "code", scope: "openid", redirect_uri: `${process.env.SQL_URL ?? "http://127.0.0.1:8525"}/auth/callback`, code_challenge: "x".repeat(43), code_challenge_method: "S256", prompt: "none", state: "s" })}`).catch(() => {}); need(/login_required/.test(q.url()), "still signed in to Keycloak"); } finally { await q.close(); } });
}
async function afterwards({ x, u, ticket }) {
  const cookies = await x.cookies();
  const r = await x.request.get(`${SS}/api/v1/me/`, { maxRedirects: 0 }); note("ten minutes later, Superset is closed too", u, !cookies.some((c) => c.name === "hcm_superset") ? null : r.status() === 401, `it answers ${r.status()}`);
  const d = ticket && // the pass as it was, even if the browser has dropped it by now
    await fetch(`${BRIDGE}/api/drafts/0`, { headers: { cookie: `hack_bridge=${ticket.value}` } }); note("ten minutes later, the bridge is closed too", u, ticket ? d.status === 401 : null, `its cookie still works (${d?.status})`);
}

const b = await start(), done = [];
try {
  for (const u of people) done.push(await walk(b, u));
  for (const d of done) await signOut(d);
  if (process.env.QUICK) for (const d of done) for (const s of ["Superset", "the bridge"]) note(`ten minutes later, ${s} is closed too`, d.u, null);
  else { console.log("waiting 10 minutes for old sign-ins to run out"); await new Promise((r) => setTimeout(r, 610_000)); for (const d of done) await afterwards(d); }
} finally { await b.close(); }
const w = Math.max(...[...table.keys()].map((s) => s.length));
console.log(`\n${"".padEnd(w)}  ${people.map((u) => u.padEnd(9)).join("")}`);
for (const [s, r] of table) console.log(`${s.padEnd(w)}  ${people.map((u) => (r[u] === undefined ? "-" : r[u] === null ? "skipped" : r[u] ? "ok" : "FAIL").padEnd(9)).join("")}`);
if (detail.length) console.log(`\nWhat failed:\n${detail.map((d) => `- ${d}`).join("\n")}\nPictures: ${OUT}`);
process.exit(detail.length ? 1 : 0);
