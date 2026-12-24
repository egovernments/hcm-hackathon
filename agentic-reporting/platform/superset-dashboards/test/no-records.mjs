// "No records", never 0%: opens My area and My ward on the throwaway Superset as three extra people whose places have none, and reads what is on the page.
// The extra people exist only on 8533. Run: node test/no-records.mjs
import { mkdirSync, readFileSync } from "node:fs"; import { join } from "node:path";
import { launch } from "../../../ui/app/test/browser.mjs"; import { loadPolicy } from "../../access/lib/policy.mjs"; import { openData } from "../../access/lib/duck-source.mjs"; import { loadPeople } from "../../access/lib/people.mjs"; import { supersetTool } from "../../access/lib/tool-superset.mjs";
import { HERE } from "../lib.mjs"; import { signedIn } from "./sign-in.mjs"; // HCM_METRICS_FILE=<draft> tests a draft: the access owner's code puts the metrics on again
const L = join(HERE, ".local"), url = process.env.TRIAL_SUPERSET_URL ?? "http://127.0.0.1:8533", OUT = process.env.OUT ?? join(L, "shots"); mkdirSync(OUT, { recursive: true });
const TRY = [["try-area", "district", "Tovunambo/Wexavek"], ["try-ward", "supervisor", "Tovunambo/Wexavek/Dreunador"], ["try-zero", "supervisor", "Zemebodor/Belepim/Belozu"]];
const P = loadPolicy(), d = await openData(join(L, "data/reporting.duckdb")), who = await loadPeople(P, { live: false }), like = who.people.find((p) => p.tenant === "HCMDEMO" && p.roles[0] === "district");
const tool = await supersetTool(P, { url, user: "admin", password: readFileSync(`${L}/secrets/superset_admin`, "utf8").trim(), tables: Object.fromEntries(Object.entries(d.columns).map(([k, v]) => [k, v.map((x) => x.name)])), partnerAll: d.all, secretsFile: `${L}/people.json` });
const put = async (people) => { const c = (await tool.plan(people)).changes.filter((x) => x.do !== "report"); await tool.apply(c); return c.length; };
let bad = 0; const say = (ok, w) => { if (!ok) bad++; console.log(ok ? "ok  " : "FAIL", w); };
const b = await launch();
try {
  if (process.env.HCM_METRICS_FILE) console.log("metrics from", process.env.HCM_METRICS_FILE);
  console.log(`extra people: ${await put([...who.people, ...TRY.map(([username, role, area]) => ({ ...like, username, name: username, roles: [role], areas: [area] }))])} changes`);
  const rison = (v) => Array.isArray(v) ? `!(${v.map(rison).join(",")})` : v && typeof v === "object" ? `(${Object.entries(v).map(([k, x]) => `${rison(k)}:${rison(x)}`).join(",")})` : typeof v === "string" ? (/^[A-Za-z_][\w-]*$/.test(v) ? v : `'${v.replace(/[!']/g, "!$&")}'`) : String(v);
  const see = async (p, dash, cols, list, file, size = { width: 1440, height: 2300 }) => {
    const { x, g } = await signedIn(b, url, p, size), mask = {}; for (const [name, [col, val]] of Object.entries(cols)) { const id = `NATIVE_FILTER-${dash}-${name}`; mask[id] = { id, extraFormData: { filters: [{ col, op: "IN", val: [val] }] }, filterState: { value: [val], label: val }, ownState: {} }; }
    await g.goto(`${url}/superset/dashboard/hcmdemo-${dash}/?native_filters=${encodeURIComponent(rison(mask))}`); const chart = g.locator(`[data-test-chart-name="${list}"]`); await chart.locator("tbody tr").first().waitFor({ timeout: 120000 }); await g.waitForTimeout(4000);
    const rows = await chart.locator("tbody tr").evaluateAll((l) => l.map((r) => [...r.cells].map((c) => { const a = getComputedStyle(c, "::after").content; return { t: c.classList.contains("dt-is-null") && a !== "none" && getComputedStyle(c).fontSize === "0px" ? a.replace(/"/g, "") : c.innerText.trim(), color: getComputedStyle(c).color }; })));
    const all = await g.locator("body").innerText(); await g.screenshot({ path: `${OUT}/${file}.png` }); await x.close(); return { rows, all, chart: list };
  };
  const C3 = { campaign: ["campaign", "SMC 2026"], cycle: ["cycle", "Cycle 3"] }, show = (r) => r.map((c) => c.t).join(" | ");
  const a = await see("try-area", "my-area", C3, "Ten lowest health facilities", "no-records-area"); a.rows.forEach((r) => console.log("    ", show(r))); const fa = a.rows.find((r) => /Fliezu/.test(show(r)));
  say(!/Fliezu/.test(show(a.rows[0])), "My area: Fliezu is not first"); say(!fa || /No records/.test(show(fa)), `My area: Fliezu ${fa ? "says No records" : "is not in the ten"}`); say(/not ranked: see “Health facilities with no records/.test(a.all), "My area: the note under the list can be read"); say(a.all.split("Fliezu").length > 1, "My area: Fliezu is in the list of facilities with no records");
  const w = await see("try-ward", "my-ward", C3, "Ten lowest communities", "no-records-ward-phone", { width: 360, height: 2700 }); w.rows.forEach((r) => console.log("    ", show(r)));
  say(w.rows.every((r) => !/^0(\.0)?%$/.test(r[1].t)), "My ward: no 0% for a place without records"); say(/not ranked/.test(w.all), "My ward: the note can be read");
  const one = await see("try-area", "my-area", { ...C3, ward: ["ward", "Dreunador"] }, "Ten lowest health facilities", "no-records-short"); one.rows.forEach((r) => console.log("    ", show(r))); const f = one.rows.at(-1);
  say(/Fliezu.*No records/.test(show(f)), "a short list: Fliezu comes last and says No records"); say(f.some((c) => c.t === "550"), "its target is still 550");
  const z = await see("try-zero", "my-ward", { ...C3, "campaign-day": ["campaign_day", "Day 04"] }, "Ten lowest communities", "real-zero"); z.rows.forEach((r) => console.log("    ", show(r)));
  say(z.rows.some((r) => /Oruimoxa/.test(show(r)) && /(^|\| )0(\.0)?%/.test(show(r))), "a real 0% (Oruimoxa, Day 04) stays 0%");
} catch (e) { say(false, e.message.slice(0, 400)); }
await b.close(); await put(who.people).then((n) => console.log(`extra people away again: ${n} changes`), (e) => console.log(`the extra people stay on this Superset: ${e.message.slice(0, 120)}`)); d.close?.(); process.exit(bad ? 1 : 0);
