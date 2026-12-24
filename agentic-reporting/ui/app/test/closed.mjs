// An account that may see no figures: every place says so once, with nothing to try again. A stand-in gives the refusal the real service gives.
import { APP, start } from "./kit.mjs";
const { page, step, end } = await start("closed"), WHY = "Access administrators look after people and access. They see no reports or numbers.", home = APP.replace(/\/?$/, "/");
const p = await page("national"); for (const path of ["**/guide/model**", "**/studio/pack"]) await p.route(path, (r) => r.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ ok: false, code: "NOT_PERMITTED", error: WHY }) }));
for (const at of ["home", "ask", "reports", "data"]) await step(`${at}: the reason, and nothing to try again`, async () => {
  await p.goto("about:blank"); await p.goto(home + "#/" + at); await p.getByRole("heading", { name: "You have no reports to see here." }).waitFor(); const t = await p.locator("body").innerText();
  if (/reach the data|Try again/.test(t)) throw new Error(t.slice(0, 300)); return t.split(WHY).length === 2 && !await p.locator(".ch-launch").count(); }, p);
const q = await page("partner"); await step("a partner, who has no chat, gets no button for it and no ready questions", async () => { await q.goto(home); await q.locator(".who-btn").waitFor(); await q.waitForTimeout(2500); return !await q.locator(".ch-launch:visible, .ask-low:visible, .ch-q:visible").count(); }, q);
await end([/403/]);
