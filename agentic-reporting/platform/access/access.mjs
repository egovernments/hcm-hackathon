#!/usr/bin/env node
// ./access plan|apply|check|test|who|why      One policy, compiled into every tool. See README.md.
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { FILE as BRIDGE } from "./lib/bridge-datasets.mjs";
import { DATA_FILE } from "./lib/duck-source.mjs";
import { hash } from "./lib/compile.mjs";
import { NAMES, LIMITS, TOOLS, planAll } from "./lib/tools.mjs";
import { PolicyError, canDo, canSee, claimsOf, loadPolicy, placeText, resolve } from "./lib/policy.mjs";
import { idOf, loadPeople } from "./lib/people.mjs";
import { askReaders } from "./lib/readers.mjs";
const [cmd, ...rest] = process.argv.slice(2), opt = (k) => { const i = rest.indexOf(`--${k}`); return i < 0 ? null : rest[i + 1]; }, words = rest.filter((x, i) => !x.startsWith("--") && !rest[i - 1]?.startsWith("--"));
const keys = opt("tool")?.split(",") ?? NAMES, tenant = opt("tenant"), full = rest.includes("--full"), MARK = { add: "+", change: "~", remove: "-", report: "!" };
const HELP = `./access plan  [--tenant HCMDEMO] [--tool superset,clickhouse] [--full]   what would change. Changes nothing
./access apply [--tenant …] [--tool …]                                  makes it so. Safe to repeat; only touches hcm_ things
./access keep                                                           for the timer: carries the policy and Keycloak's people into ClickHouse and Superset
./access check [--tenant …] [--tool …]                                  did anyone change something by hand? Can every service still read the policy? Exit code 1 if not
./access test  [--tool …] [--tries]                                    asks every tool the same questions as each person. --tries: also with forged, old or other people's sign-ins, and saving or changing things. Only on a copy
./access table                                                          the last test, person by tool
./access who   HCMDEMO.district                                         what one person may see and do
Tools: ${NAMES.join(", ")}`;
const last = (k = "lastGood") => { try { return JSON.parse(readFileSync(new URL("./state/keep.json", import.meta.url), "utf8"))[k] ?? null; } catch { return null; } };
try {
  if (!["plan", "apply", "check", "test", "who", "table", "keep"].includes(cmd)) { console.log(HELP); process.exit(cmd ? 2 : 0); }
  const bad = keys.find((k) => !NAMES.includes(k)); if (bad) throw new Error(`There is no tool "${bad}". Tools: ${NAMES.join(", ")}`);
  const P = loadPolicy(); if (tenant && !P.data.tenants[tenant]) throw new Error(`The policy has no tenant "${tenant}".`);
  if (cmd === "test") {
    const { runMatrix } = await import("./matrix/run.mjs"); let failed = 0;
    await runMatrix({ keys, tries: rest.includes("--tries"), onTool: (k, t) => { failed += t.failed + (t.down ? 1 : 0); console.log(`${t.label.padEnd(14)} ${t.passed} right, ${t.failed} wrong, ${t.known} known gap  [${t.how}, ${t.seconds}s]${t.down ? `  STOPPED: ${t.down}` : ""}`); if (!rest.includes("--tries")) { for (const c of t.checks.filter((x) => !x.ok)) console.log(`   ${c.known ? "known gap" : "WRONG"}  ${c.role}: ${c.question}`); return; } for (const c of t.checks.filter((x) => !x.ok)) console.log(`   ${c.known ? "known gap" : "WRONG"}  ${c.person}: ${c.question}. Policy: ${c.want}. Tool: ${c.got}. ${c.why ?? ""}`); for (const g of t.notTested) console.log(`   not tested: ${g.what}: ${g.why}`); } });
    process.exit(failed ? 1 : 0);
  }
  if (cmd === "table") {
    const t = JSON.parse(readFileSync(new URL("./state/matrix.json", import.meta.url), "utf8")), ids = [...new Set(NAMES.flatMap((k) => t.tools[k]?.checks.map((c) => c.person) ?? []))].sort(), cell = (k, id) => { const c = t.tools[k]?.checks.filter((x) => x.person === id) ?? [], bad = c.filter((x) => !x.ok && !x.known).length; return c.length ? `${bad ? `FAIL ${bad} of` : "pass"} ${c.length}${c.some((x) => x.known) ? "*" : ""}` : "-"; };
    console.log(`| Person | Role | ${NAMES.map((k) => TOOLS[k]).join(" | ")} |\n|${"---|".repeat(NAMES.length + 2)}`); for (const id of ids) console.log(`| ${id} | ${NAMES.flatMap((k) => t.tools[k]?.checks ?? []).find((c) => c.person === id)?.role || "-"} | ${NAMES.map((k) => cell(k, id)).join(" | ")} |`);
    console.log("\nThe number is how many questions and attempts were made as that person. * one of them is a known gap."); process.exit(0);
  }
  const at = (f) => new URL(`./state/${f}`, import.meta.url), put = (f, x) => { writeFileSync(at(f + ".new"), JSON.stringify(x), { mode: 0o600 }); renameSync(at(f + ".new"), at(f)); };
  /** For the bridge: every dataset we make, and a fingerprint of its SQL. Written whole, then renamed. */
  const listDatasets = (p) => { const l = p.key === "superset" && p.handle?.datasets?.(); if (!l?.length) return; const f = new URL("./compiled/superset-datasets.json", import.meta.url), text = `[\n${l.map((x) => JSON.stringify(x)).join(",\n")}\n]\n`; if (existsSync(f) && readFileSync(f, "utf8") === text) return; writeFileSync(new URL(f + ".new"), text); renameSync(new URL(f + ".new"), f); };
  if (["apply", "keep"].includes(cmd)) { // one at a time
    const f = at("applying"), running = () => { try { process.kill(Number(readFileSync(f, "utf8")), 0); return true; } catch (e) { return e.code === "EPERM"; } };
    if (existsSync(f) && !running()) rmSync(f, { force: true });
    try { writeFileSync(f, String(process.pid), { flag: "wx" }); } catch { throw new Error("Another apply is running. Try again when it has finished."); }
    process.on("exit", () => rmSync(f, { force: true }));
  }
  const who = await loadPeople(P);
  // A list from the demo file may be old, and would give someone back what Keycloak has taken away.
  if (["apply", "keep"].includes(cmd) && !who.live) { const why = "Keycloak doesn't answer, so it isn't known who has which role and place. Nothing was changed."; if (cmd === "keep") put("keep.json", { at: new Date().toISOString(), ok: false, why, lastGood: last() }); throw new Error(why); }
  if (who.live) put("people.json", { at: new Date().toISOString(), live: true, people: [...who.people, ...who.broken].map(({ tenant, username, roles, areas, campaigns }) => ({ tenant, username, roles, areas, campaigns })) });
  if (cmd === "keep") {
    const did = [], bad = [];
    // Superset writes every read into its own small database. So it is only asked when the policy, the people, the data or this program changed, or an hour has passed (for changes made by hand).
    const files = [new URL("./policy.yaml", import.meta.url), ...[DATA_FILE, BRIDGE].filter(existsSync), ...["compile", "tool-superset", "bridge-datasets", "uncovered", "partner", "policy"].map((f) => new URL(`./lib/${f}.mjs`, import.meta.url))], print = hash([files.map((f) => statSync(f).mtimeMs), new Date().toISOString().slice(0, 10), who.people]), was = last("superset"), rest = was?.print === print && Date.now() - Date.parse(was.at) < 3600_000;
    let ss = rest ? was : null;
    for (const p of await planAll(P, who.people, rest ? ["clickhouse"] : ["clickhouse", "superset"], { rulesOnly: true })) try {
      if (p.down) throw new Error(`can't be reached (${p.down})`);
      if (p.danger?.length) bad.push(`${p.tool}: OPEN WITHOUT ROW RULES. ${p.danger.join("; ")}`.slice(0, 900));
      const todo = p.changes.filter((c) => c.do !== "report"); if (!todo.length) { listDatasets(p); if (p.key === "superset") ss = { at: new Date().toISOString(), print }; continue; }
      await p.handle.apply(todo); did.push(...todo.map((c) => `${p.tool}: ${c.plain}`));
      listDatasets(p);
      const left = (await p.handle.plan(who.people)).changes.filter((c) => c.do !== "report"); if (left.length) throw new Error(`${left.length} settings still differ, such as: ${left[0].plain}`);
      if (p.key === "superset") ss = { at: new Date().toISOString(), print };
    } catch (e) { bad.push(`${p.tool} ${e.message}`.slice(0, 300)); }
    const now = new Date().toISOString(); put("keep.json", { at: now, ok: !bad.length, ...(bad.length ? { why: bad.join("; ") } : {}), changed: did.length, lastGood: bad.length ? last() : now, superset: ss });
    for (const x of did) console.log(`changed  ${x}`); if (bad.length) { console.error(`WARNING  ${bad.join("; ")}`); process.exit(1); }
    if (!did.length) console.log("Nothing to change."); process.exit(0);
  }
  if (cmd === "who") {
    const p = [...who.people, ...who.broken].find((x) => idOf(x) === words[0] || (x.username === words[0] && x.tenant === "HCMDEMO")); if (!p) throw new Error(`Nobody is called "${words[0] ?? ""}". Write TENANT.username.`);
    const w = resolve(P, claimsOf(p, p.tenant)); if (!w.ok) { console.log(`${p.name}: no access. ${w.text}`); process.exit(0); }
    console.log(`${p.name}, ${w.label}, ${w.tenantLabel}\n${w.plain}\nPlaces: ${w.version === "none" ? "no numbers" : placeText(w.places)}\nCampaigns: ${w.campaigns.join(", ") || "none"}\nMay: ${Object.keys(P.data.actions).filter((a) => canDo(P, w, a).ok).map((a) => P.data.actions[a].label.toLowerCase()).join(", ")}\nHidden measures: ${Object.entries(P.data.measures).filter(([, g]) => !canSee(P, w, { measure: g.keys[0] }).ok).map(([, g]) => g.label.toLowerCase()).join(", ") || "none"}`);
    process.exit(0);
  }
  if (!rest.includes("--json")) console.log(`People: ${who.people.length} with access and ${who.broken.length} without, from ${who.source}.${tenant ? ` Only ${tenant}.` : ""}\n`);
  const readers = cmd === "check" && !opt("tool") ? await askReaders() : [], plans = await planAll(P, who.people, keys), json = rest.includes("--json");
  if (json && cmd !== "check") throw new Error("--json works with check only.");
  if (json) { console.log(JSON.stringify({ at: new Date().toISOString(), policy: P.id, people: who.source, readers, tools: Object.fromEntries(plans.map((p) => [p.key, { tool: p.tool, down: p.down ?? null, total: p.total, notes: [...(p.danger ?? []).map((x) => `OPEN WITHOUT ROW RULES: ${x}`), ...p.notes], changes: p.changes.map((c) => ({ do: c.do, tenant: c.tenant ?? null, plain: c.plain })) }])) })); process.exit(0); } let open = 0, down = 0, asked = 0;
  for (const p of plans) {
    const mine = p.changes.filter((c) => !tenant || !c.tenant || c.tenant === tenant).sort((a, b) => (b.do === "report") - (a.do === "report")), doable = mine.filter((c) => c.do !== "report"); open += doable.length; asked += mine.length - doable.length;
    console.log(`${p.tool}: ${p.down ? `can't be reached (${p.down}). Not compared.` : mine.length ? `${doable.length} to change${mine.length > doable.length ? `, ${mine.length - doable.length} to look at` : ""}, of ${p.total}` : `as the policy says (${p.total} settings)`}`); down += p.down ? 1 : 0;
    if (cmd !== "apply") { for (const c of full ? mine : mine.slice(0, 12)) console.log(`  ${MARK[c.do]} ${c.plain}`); if (!full && mine.length > 12) console.log(`  … and ${mine.length - 12} more (--full shows all)`); }
    for (const n of p.danger ?? []) { console.log(`  OPEN WITHOUT ROW RULES: ${n}`); asked++; }
    for (const n of p.notes) console.log(`  note: ${n}`);
    if (cmd === "plan") for (const [what, then] of LIMITS[p.key] ?? []) console.log(`  can't enforce: ${what}. So: ${then}.`);
    if (cmd === "apply" && !p.down) listDatasets(p);
    if (cmd === "apply" && doable.length) { await p.handle.apply(doable); const after = (await p.handle.plan(who.people)).changes.filter((c) => c.do !== "report" && (!tenant || !c.tenant || c.tenant === tenant)); console.log(after.length ? `  ${after.length} still differ: ${after.slice(0, 3).map((c) => c.plain).join("; ")}` : `  done: ${doable.length} changed, and it now matches`); if (after.length) process.exitCode = 1; }
  }
  if (readers.length) { console.log("\nServices that read the policy, asked with a real sign-in:"); for (const r of readers) console.log(`  ${r.ok ? "ok" : "NO"}  ${r.name} (${r.port}): ${r.said}`); }
  const refuse = readers.filter((r) => !r.ok).length;
  if (cmd === "check") { console.log(open || down || asked || refuse ? `\n${open} settings differ from the policy, ${asked} to look at, ${down} tools couldn't be reached, ${refuse} services can't use the policy.` : `\nEvery tool matches the policy.`); process.exitCode = open || down || asked || refuse ? 1 : 0; }
  if (cmd === "apply" && down) { console.error(`\nNOT DONE EVERYWHERE: ${down} tool${down === 1 ? "" : "s"} couldn't be reached and still ${down === 1 ? "has" : "have"} the old rules.`); process.exit(1); }
  process.exit();
} catch (e) { console.error(e instanceof PolicyError ? `The policy can't be used, so nothing was done.\n${e.problems?.map((x) => `  - ${x}`).join("\n") ?? e.message}` : e.message); process.exit(2); }
