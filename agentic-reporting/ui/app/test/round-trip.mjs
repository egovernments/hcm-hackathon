// A report made in Report setup, opened here, one word changed and saved: everything else must be as Report setup wrote it, or it couldn't open it again.
// SPECS=file.json holds such reports as { name: { spec } }. They are saved as new reports of the made-up state person and removed again. Nothing is sent.
import fs from "node:fs";
import { APP, TITLE, api, settled, start, wipe } from "./kit.mjs";
const NEW = new Set(["id", "createdBy", "createdAt", "updatedAt"]); // given by the sharing service for each report
/** Every place where two specs differ, as "sections.3.note: before → after". */
export function differences(a, b, at = "") {
  if (a === b || JSON.stringify(a) === JSON.stringify(b)) return [];
  if (a && b && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b)) return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => at || !NEW.has(k)).flatMap((k) => differences(a[k], b[k], at ? `${at}.${k}` : k));
  return [`${at}: ${JSON.stringify(a)?.slice(0, 160)} → ${JSON.stringify(b)?.slice(0, 160)}`];
}
const { page, step, end } = await start("round-trip"), T = TITLE("round trip"), all = JSON.parse(fs.readFileSync(process.env.SPECS, "utf8"));
try {
  const p = await page("state", 1366, 768);
  for (const [name, { spec }] of Object.entries(all)) {
    const made = await api("state", "/reports", "POST", { spec: { ...spec, title: `${T} ${name}` } }), id = made.report?.id; if (!id) throw new Error(`${name} can't be saved: ${JSON.stringify(made).slice(0, 300)}`);
    const was = (await api("state", `/reports/${id}`)).report;
    await step(`${name}: opens in the editor, without anything to save`, async () => { await p.goto(`${APP}#/report/${id}`); await p.locator(".editor h1, .editor .rep-title", { hasText: `${T} ${name}` }).first().waitFor(); /* not the one before it, which may still stand there */ await settled(p); await p.waitForTimeout(500); return /Version 1 saved/.test(await p.locator(".edbar").innerText()); }, p);
    await step(`${name}: one word is changed by hand and saved`, async () => {
      await p.locator(".editor .sec-title").first().click(); await p.locator(".tools").getByRole("button", { name: "Note", exact: true }).click(); await p.keyboard.press("Control+a"); await p.keyboard.type("Agreed"); await p.keyboard.press("Control+Enter"); await p.waitForTimeout(300);
      await p.locator(".edbar").getByRole("button", { name: "Save", exact: true }).click(); const d = p.locator("dialog"); await d.getByRole("button", { name: /^Save/ }).last().click(); await d.waitFor({ state: "detached" });
    }, p);
    await step(`${name}: nothing but that word is different`, async () => { const now = (await api("state", `/reports/${id}`)).report, d = differences(was.spec, now.spec); d.forEach((x) => console.log("      ", x)); if (now.version !== was.version + 1) console.log(`       version ${was.version} → ${now.version}`); return d.length > 0 && d.every((x) => /^sections\.\d+\.note: .* → "Agreed"$/.test(x) || /^wording\b/.test(x)); }, p);
  }
  await step("whoever came by the report's address is out again with one Back", async () => { const own = await api("state", "/reports", "POST", { spec: { ...Object.values(all)[0].spec, title: `${T} one back` } }); await p.goto("about:blank"); await p.goto(`${APP}#/report/${own.report.id}`); await p.locator(".editor h1", { hasText: "one back" }).waitFor(); await settled(p); await p.goBack(); return p.url() === "about:blank"; }, p);
  // The way back. SETUP is what the app's own server was started with; without it there is no link to test.
  if (process.env.SETUP) {
    const [t] = (await api("state", "/templates")).templates.filter((x) => /End-of-campaign/i.test(x.title)), made = await api("state", `/templates/${t.id}/use`, "POST", { title: `${T} from a template`, save: true, values: { campaign: "SMC 2026", area: "Zemebodor", period: "all" } }), id = made.report?.id, item = p.locator(".pop .menu button", { hasText: "Open in Report setup" }), more = () => p.locator(".edbar").getByRole("button", { name: "More", exact: true }).click();
    await step("a report made from a template has the way back to Report setup, by its number", async () => { if (!id) throw new Error(JSON.stringify(made).slice(0, 300)); await p.goto(`${APP}#/report/${id}`); await p.locator(".editor h1", { hasText: "from a template" }).waitFor(); await settled(p); await more(); await p.context().route(`${process.env.SETUP}/**`, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "Report setup" })); const [q] = await Promise.all([p.context().waitForEvent("page"), item.click()]); await q.waitForLoadState(); const u = q.url(); await q.close(); return u === `${process.env.SETUP}/#/reports/${id}`; }, p);
    await step("with unsaved changes it waits, and says why", async () => { await p.locator(".bar-title input").fill(`${T} from a template, changed`); await p.keyboard.press("Tab"); await more(); return await item.isDisabled() && /Save your changes first/.test(await item.innerText()); }, p);
    await step("a report that wasn't made from a template has no such link", async () => { await p.reload(); await p.goto(`${APP}#/reports`); const own = await api("state", "/reports", "POST", { spec: { ...Object.values(all)[0].spec, title: `${T} on its own` } }); await p.goto(`${APP}#/report/${own.report.id}`); await p.locator(".editor h1", { hasText: "on its own" }).waitFor(); await settled(p); await more(); await p.locator(".pop .menu button", { hasText: "History" }).waitFor(); return !await item.count(); }, p);
  }
} finally { await wipe("state", T); await end(); }
