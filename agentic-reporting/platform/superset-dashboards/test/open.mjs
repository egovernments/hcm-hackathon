// Opens each dashboard as the people it is for, takes a picture, and lists which dashboards each person is offered. Run: node test/open.mjs [district,state] [wide|phone]
import { mkdirSync } from "node:fs"; import { join } from "node:path";
import { launch } from "../../../ui/app/test/browser.mjs"; import { HERE } from "../lib.mjs"; import { signedIn } from "./sign-in.mjs";
export const OPENS = { national: "campaign-results", state: "my-area", district: "my-area", analyst: "my-area", supervisor: "my-ward", partner: "partner-summary" };
const url = (process.env.SUPERSET_URL ?? process.env.TRIAL_SUPERSET_URL ?? "http://127.0.0.1:8533").replace(/\/$/, ""), OUT = process.env.OUT ?? join(HERE, ".local/shots"); mkdirSync(OUT, { recursive: true });
const who = (process.argv[2] ?? Object.keys(OPENS).join(",")).split(","), phone = process.argv[3] === "phone", b = await launch(); let bad = 0;
for (const p of who) { try {
    const { x, g } = await signedIn(b, url, p, phone ? { width: 360, height: 2300 } : { width: Number(process.env.WIDTH ?? 1440), height: Number(process.env.HEIGHT ?? 1900) }), errors = []; g.on("pageerror", (e) => errors.push(e.message.slice(0, 120)));
  const refused = new Set(); g.on("response", (r) => { if (r.status() >= 400) refused.add(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
  const list = await g.evaluate(async (at) => (await (await fetch(at)).json()).result.map((d) => d.dashboard_title), `${new URL(url).pathname.replace(/\/$/, "")}/api/v1/dashboard/`);
  await g.goto(`${url}/superset/dashboard/hcmdemo-${OPENS[p]}/`); await g.locator(".superset-legacy-chart-big-number .header-line").first().waitFor({ timeout: 60000 }).catch(() => {});
  const drawn = await g.waitForFunction(() => { const l = [...document.querySelectorAll(".dashboard-component-chart-holder")].filter((c) => c.querySelector("[data-test='slice-header']")); return l.length > 2 && l.every((c) => c.querySelector("canvas, table, .header-line, .ant-empty")); }, null, { timeout: 90000 }).then(() => true, () => false); if (!drawn) { bad++; console.log(`${p}: not every chart was drawn`); } await g.waitForTimeout(3000);
  const read = () => g.locator(".dashboard-component-chart-holder").evaluateAll((l) => l.map((c) => [c.querySelector("[data-test='slice-header'] .header-title")?.textContent?.trim(), c.querySelector(".header-line")?.textContent?.trim() ?? (c.querySelector("canvas") ? "drawn" : c.querySelector("table") ? `${c.querySelectorAll("tbody tr").length} rows` : c.innerText.replace(/\s+/g, " ").slice(-90))]));
  const parts = await read(); await g.screenshot({ path: `${OUT}/${p}${phone ? "-phone" : ""}.png` });
  for (const t of await g.locator(".dashboard .ant-tabs-tab").allInnerTexts().then((l) => l.slice(1))) { await g.locator(".dashboard .ant-tabs-tab", { hasText: t }).click(); await g.waitForFunction(() => { const l = [...document.querySelectorAll(".ant-tabs-tabpane-active .dashboard-component-chart-holder")].filter((c) => c.querySelector("[data-test='slice-header']")); return l.length > 0 && l.every((c) => c.querySelector("canvas, table, .header-line, .ant-empty")); }, null, { timeout: 90000 }).catch(() => { bad++; console.log(`${p}: not every chart of “${t}” was drawn`); }); await g.waitForTimeout(2000); parts.push([`[tab] ${t}`, ""], ...(await read())); await g.screenshot({ path: `${OUT}/${p}${phone ? "-phone" : ""}-${t.split(/[ ,]/)[0].toLowerCase()}.png` }); }
  const failed = parts.filter(([, v]) => /error|denied|permission|unexpected/i.test(v)); if (!parts.length || failed.length || errors.length) bad++;
  console.log(`${p}: offered ${list.join(", ") || "nothing"}\n${parts.map((r) => "   " + r.join(": ")).join("\n")}${refused.size ? `\n   refused: ${[...refused].join(", ")}` : ""}${errors.length ? `\n   page errors: ${errors}` : ""}`);
  await x.close();
} catch (e) { bad++; console.log(`${p}: ${e.message.slice(0, 200)}`); } }
await b.close(); process.exit(bad ? 1 : 0);
