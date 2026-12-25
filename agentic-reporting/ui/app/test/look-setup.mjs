// A quick look at every address of the one app as one role: what the page says, and what fails. Reads only. APP=http://… node test/look-setup.mjs state
import { start, APP, OUT } from "./kit.mjs";
const who = process.argv[2] ?? "state", { page, step, end } = await start("look-" + who), p = await page(who);
for (const h of ["reports", "templates", "setup/t_campaign-review", "schedules", "inbox", "campaigns", "integrations"]) await step(h, async () => {
  const failed = [], see = (r) => { if (r.status() >= 400 && !/\/auth\/me/.test(r.url())) failed.push(`${r.status()} ${new URL(r.url()).pathname}`); }; p.on("response", see);
  await p.goto(APP.replace(/\/?$/, "/") + "#/" + h); await p.locator("main h1, main h2").first().waitFor(); await p.waitForTimeout(h.startsWith("setup/") ? 9000 : 2500); p.off("response", see);
  await p.screenshot({ path: `${OUT}/look-${who}-${h.replace(/\W/g, "_")}.png` }); const t = (await p.locator("main").innerText()).replace(/\s+/g, " "); console.log("   ", h, "|", t.slice(0, 260), failed.length ? "| FAILED " + [...new Set(failed)].join(", ") : ""); return t.length > 60 && !failed.length;
}, p);
await end();
