// In a real browser on a copy: PAGE=http://…/feedback/ PICTURES=<folder> node test/browser.mjs [person of the copy]. It writes comments into the copy's list and takes them back.
import assert from "node:assert/strict";
import { launch } from "../../../ui/app/test/browser.mjs";

const PAGE = process.env.PAGE, who = process.argv[2] ?? "district", pics = process.env.PICTURES, b = await launch(); let bad = 0;
const c = await b.newContext({ viewport: { width: 1366, height: 844 } }), p = await c.newPage(); p.setDefaultTimeout(20000);
await c.addInitScript((w) => { if (!localStorage.getItem("cr.person")) localStorage.setItem("cr.person", JSON.stringify(w)); }, who);
p.on("pageerror", (e) => { bad++; console.log("page error:", e.message); }); p.on("console", (m) => { if (/Content Security|Refused to/.test(m.text())) { bad++; console.log("console:", m.text().slice(0, 200)); } });
const step = async (name, f) => { try { const r = await f(); console.log("ok   ", name, r ?? ""); } catch (e) { bad++; console.log("FAIL ", name, "|", String(e.message).split("\n").slice(0, 4).join(" ").slice(0, 400)); } }, shot = (n) => pics && p.screenshot({ path: `${pics}/${n}.png` });
const app = p.frameLocator("#app"), go = async (to) => { await p.evaluate((t) => { document.getElementById("app").contentWindow.location.href = t; }, to); await p.waitForTimeout(6000); };
const middle = async (l) => { await l.scrollIntoViewIfNeeded(); const r = await l.boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
/** Sets a pin on something and says how far it stands from there. */
const comment = async (l, text) => {
  await l.waitFor(); const [x, y] = await middle(l); await p.locator("#bar").getByRole("button", { name: "Comment", exact: true }).click(); await p.mouse.click(x, y); await p.getByLabel("Your comment").fill(text); await p.getByRole("button", { name: "Save" }).click();
  await p.locator("#box h2").filter({ hasText: /^Comment \d/ }).waitFor(); const id = (await p.locator("#box h2").innerText()).split(" ")[1]; await p.locator("#box").getByRole("button", { name: "Close" }).click(); await near(id, l); return id;
};
const near = async (id, l) => { const pin = p.locator(`.pin[data-id="F${id}"]`); await pin.waitFor(); await p.waitForTimeout(400); const [x, y] = await middle(l); await p.waitForTimeout(200); const r = await pin.boundingBox(); const d = Math.hypot(r.x + 2 - x, r.y + r.height - y); assert.ok(d < 14, `the pin stands ${Math.round(d)} pixels away`); };
const ids = [];

await p.goto(PAGE); await p.waitForTimeout(6000); await shot(`${who}-start`);
await step("the app stands in the frame and can be read", async () => { assert.equal(await p.locator("#gone").isHidden(), true); return (await app.locator("h1").first().innerText()).slice(0, 80); });
await step("the warning can be read without opening anything", async () => { const { notice } = await (await c.request.get(`${PAGE}api/comments`)).json(); assert.ok(notice); const l = p.locator("#bar").getByText(notice); assert.equal(await l.isVisible(), true); const r = await l.boundingBox(); assert.ok(r.x >= 0 && r.y >= 0 && r.y + r.height <= 844); return notice; });
const read = app.getByRole("link", { name: /See the report/ }).or(app.getByRole("button", { name: /See the report/ })).first();
await step("a pin on a button presses nothing", async () => { const was = p.url(); ids.push(await comment(read, "<img src=x onerror=alert(1)> This button is easy to miss")); assert.equal(p.url(), was); assert.equal(await p.locator("#pins img, #box img, #list img").count(), 0); await shot(`${who}-pin`); });
await step("after that the button works, and the address follows", async () => { await read.click(); await app.locator("main svg").first().waitFor(); await p.waitForTimeout(1500); return p.url().split("#")[1]; });
const area = app.locator("main svg a:visible, main svg [role=button]:visible").first(), figure = app.locator("main h1").first();
await step("a pin on a headline with a figure keeps no figure", async () => { ids.push(await comment(figure, "Say the target too")); const { comments } = await (await c.request.get(`${PAGE}api/comments`)).json(), s = comments.find((x) => x.id === `F${ids.at(-1)}`).spot; assert.doesNotMatch(s.name, /\d/); return `${s.name} | ${s.at}`; });
await step("drill down in the frame", async () => { await area.click(); await p.waitForTimeout(3500); await shot(`${who}-drill`); return (await app.locator("[role=dialog] h2, aside h2, h1").first().innerText()).slice(0, 80); });
await step("a pin in the side panel", async () => { const l = app.getByText("How this is worked out").first(); ids.push(await comment(l, "In the panel")); });
await step("the editing page: a pin inside the page", async () => { await go(process.env.REPORTS ?? "/#/reports"); const change = app.getByText("Edit this report").first(); await change.click(); await p.waitForTimeout(9000); const l = app.locator("[data-at=title]").first(); ids.push(await comment(l, "In the PDF page")); await shot(`${who}-edit`); });
await step("the list leads back to the first pin, also after a reload and in another size", async () => {
  await p.setViewportSize({ width: 1100, height: 700 }); await p.reload(); await p.waitForTimeout(6000); await p.getByRole("button", { name: /^List/ }).click(); await shot(`${who}-list`);
  await p.locator("#list li button").filter({ hasText: "easy to miss" }).first().click(); await p.locator("#box h2").filter({ hasText: `Comment ${ids[0]}` }).waitFor(); await p.locator("#box").getByRole("button", { name: "Close" }).click(); if (await p.locator("#list").isVisible()) await p.locator("#list").getByRole("button", { name: "Close" }).click(); await near(ids[0], read);
});
await step("C sets a pin, but not while typing; Escape stops it", async () => { await p.locator("#bar .grip").focus(); await p.keyboard.press("c"); assert.equal(await p.locator("#pick").isVisible(), true); await p.keyboard.press("Escape"); assert.equal(await p.locator("#pick").isVisible(), false); const f = app.locator("input:visible").first(); await f.click(); await p.keyboard.type("cc"); assert.equal(await p.locator("#pick").isVisible(), false); await f.fill(""); });
await step("on a phone nothing sticks out", async () => { await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(1500); await shot(`${who}-phone`); assert.ok(await p.evaluate(() => [...document.querySelectorAll("#bar, #bar *")].every((e) => { const r = e.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1; }))); });
if (!process.env.KEEP) for (const id of ids) await c.request.post(`${PAGE}api/comments/F${id}`, { data: { back: true }, headers: { origin: new URL(PAGE).origin } });
await b.close(); console.log(bad ? `${bad} wrong` : "all well"); process.exitCode = bad ? 1 : 0;
