// "History" in the editor: who changed and sent a report, with its versions in the same list; whoever may only read it sees the versions alone.
import { api, behind, OUT, settled, start, TITLE, APP, own, wipe } from "./kit.mjs";
const { page, step, end } = await start("history"), T = TITLE("history"), home = APP.replace(/\/?$/, "/");
const spec = (title) => ({ title, campaign: "SMC 2026", audience: "internal", sections: [{ title: "Visits", show: "kpi", query: { kind: "value", measure: "tasks" } }] });
const open = async (p, id) => { await p.goto(`${home}#/report/${id}`); await settled(p); await behind(p, "History"); await p.locator("dialog .versions li").first().waitFor(); return p.locator("dialog[open]"); };
try {
  const r = (await api("state", "/reports", "POST", { spec: spec(own(T)) })).report;
  await api("state", `/reports/${r.id}`, "PUT", { spec: spec(own(T) + " b"), baseVersion: 1, note: "Shorter title" });
  await api("state", `/reports/${r.id}/access`, "PUT", { level: "shared", with: [{ person: "district" }] });
  await api("state", "/shares", "POST", { reportId: r.id, channel: "email", to: ["me", "district"], format: "link" });
  const p = await page("state");
  await step("the list says who made, changed and sent it, and to how many", async () => { const t = await (await open(p, r.id)).innerText(); await p.screenshot({ path: `${OUT}/history.png` }); for (const w of [/Sent it to 2 people\s+State programme manager/, /Changed who can open it/, /Saved version 2/, /Shorter title/, /Made it/]) if (!w.test(t)) throw new Error(`${w}: ${t.slice(0, 300)}`); }, p);
  await step("nobody it went to is named", async () => !/example\.org|district officer/i.test(await p.locator("dialog[open]").innerText()), p);
  await step("an earlier version comes back from the same list", async () => { await p.getByRole("button", { name: "Bring back version 1" }).click(); await p.locator("dialog[open]").waitFor({ state: "detached" }); return await p.locator(".bar-title input").inputValue() === own(T); }, p);
  const f = await page("state", 390, 844);
  await step("on a phone it fits", async () => { await open(f, r.id); await f.screenshot({ path: `${OUT}/history-phone.png` }); return await f.evaluate(() => { const d = document.querySelector("dialog[open]"); return d.scrollWidth <= d.clientWidth + 1; }); }, f);
  const q = await page("district"), asked = []; q.on("request", (x) => { if (/\/history$/.test(x.url())) asked.push(x.url()); });
  await step("whoever may only read it sees the versions, and nothing about sending", async () => { const t = await (await open(q, r.id)).innerText(); await q.screenshot({ path: `${OUT}/history-reader.png` }); return /Version 2/.test(t) && !/sent it|people/i.test(t) && !asked.length; }, q);
} finally { await wipe("state", "Journey test history"); }
await end([/\/guide\/model/]); // a copy may have no model behind its guide
