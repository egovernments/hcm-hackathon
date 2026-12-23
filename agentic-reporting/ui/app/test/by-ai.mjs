// What the assistant suggests shows and undoes like a change by hand: the same named changes, one step for Undo, and the next change by hand
// leaves it standing. The assistant's answers are written here, in the shape its applyChanges gives them. No AI, nothing saved or sent.
import { APP, OUT, start } from "./kit.mjs";
const { page, step, end } = await start("by-ai"), p = await page("district", 1366, 768), json = (r, b) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });
let n = 0, given = null; const T = { from: "2026-07-02T00:00:00Z", to: "2026-07-05T00:00:00Z" }, bar = (id, measure, title, x = {}) => ({ id, title, note: "", show: "bar", query: { kind: "breakdown", measure, dimension: "ward", limit: 10, ...x } });
const WRITES = { // what the assistant makes of the report, by the name of its operation
  add: (s) => ({ ...s, sections: [...s.sections, bar("ai1", "refusal_rate", "Refused visits by ward")] }),
  dates: (s) => ({ ...s, sections: s.sections.map((x) => x.query.kind ? { ...x, query: { ...x.query, time: T } } : x) }),
  title: (s) => ({ ...s, title: "Named by the assistant" }),
  swap: (s) => ({ ...s, sections: s.sections.map((x, i) => i ? x : { ...bar(x.id, "treated", "Treated by ward"), query: { ...bar("", "treated").query, ...(x.query.time ? { time: x.query.time } : {}) } }) }),
  move: (s) => ({ ...s, sections: [s.sections.at(-1), ...s.sections.slice(0, -1)] }),
  write: (s) => ({ ...s, sections: [...s.sections, { id: "ai2", title: "Conclusion", note: "", show: "text", block: "conclusion", query: {}, text: "The wards agree on the next step." }] }),
  limit: (s) => ({ ...s, filters: [...s.filters.filter((f) => f.dimension !== "ward"), { dimension: "ward", op: "eq", value: "Belozu" }] }),
  remove: (s) => ({ ...s, sections: s.sections.filter((x) => x.id !== "ai1") }),
};
await p.route("**/chat/**", async (r) => {
  const at = new URL(r.request().url()).pathname, body = r.request().postDataJSON?.() ?? {};
  if (/status$/.test(at)) return json(r, { contract: 1, on: true, simulated: true, standIn: true, me: { role: "district", label: "district", campaigns: [] }, can: {}, left: { questions: 40 }, starters: [] });
  if (/accept$/.test(at)) return json(r, { spec: given.spec, undo: given.id });
  if (/\/chat\/chat$/.test(at)) { const op = body.message.split(" ").at(-1), spec = WRITES[op](body.context.report.spec); given = { type: "proposal", id: "p_" + ++n, n: 2, kind: "change", title: `Test: ${op}`, changes: [{ op, text: `Test: ${op}` }], spec, base: "h", apply: "accept", left: [] };
    return r.fulfill({ status: 200, contentType: "application/x-ndjson", body: [{ type: "start", n: 1, conversation: "c_1", turn: "t_" + n }, given, { type: "done", n: 3, why: "finished", left: { questions: 39 } }].map((x) => JSON.stringify(x)).join("\n") + "\n" }); }
  return json(r, { ok: true });
});
const quiet = async () => { await p.waitForTimeout(500); await p.waitForFunction(() => !document.querySelector(".editor .skeleton, .editor .stale"), null, { timeout: 25000 }); }, ids = () => p.locator(".editor [data-sec]").evaluateAll((x) => x.map((e) => e.dataset.sec)), head = () => p.locator(".editor .doc-head").innerText(), title = (i) => p.locator(".editor [data-sec] .sec-title").nth(i).innerText();
const shows = async () => JSON.stringify([await ids(), await head(), await p.locator(".editor .sec-title").allInnerTexts(), await p.locator(".bar-title input").inputValue()]), marks = () => p.evaluate(() => [performance.getEntriesByName("ai-change-by-name").length, performance.getEntriesByName("ai-change-whole").length]);
const undo = p.locator(".edbar").getByRole("button", { name: "Undo", exact: true }), redo = p.locator(".edbar").getByRole("button", { name: "Redo", exact: true });
const accept = async (op) => { await p.locator(".ch-box textarea").fill(`Please ${op}`); await p.keyboard.press("Enter"); await p.locator(".ch-decide").waitFor(); await p.locator(".ch-decide .dg-btn-primary").click(); await p.locator(".ch-decide").waitFor({ state: "detached" }); await quiet(); };
const SEEN = { add: async (a) => (await ids()).length === a.length + 1, dates: async () => /2 to 4 Jul/.test(await head()), title: async () => await p.locator(".bar-title input").inputValue() === "Named by the assistant", swap: async (a) => await title(0) === "Treated by ward" && (await ids())[0] === a[0], move: async (a) => (await ids())[0] === a.at(-1), write: async () => /agree on the next step/.test(await p.locator(".editor .paper").innerText()), limit: async () => /Belozu/.test(await head()), remove: async (a) => !(await ids()).includes("ai1") && (await ids()).length === a.length - 1 };
await step("a report to work on, with chat open", async () => { await p.goto(APP + "#/reports"); await p.getByRole("button", { name: "Start from an empty page" }).click({ timeout: 60000 }); await p.locator(".starts button", { hasText: "Ranking" }).click(); await p.locator(".editor [data-sec]").first().waitFor(); await quiet(); await p.locator(".ch-launch").click(); await p.locator(".ch-box").waitFor(); return true; }, p);
for (const op of Object.keys(WRITES)) await step(`the assistant's "${op}" shows, Undo takes it back in one step, Redo brings it again`, async () => { const was = await shows(), a = await ids(); await accept(op); if (!await SEEN[op](a)) throw new Error(`not seen: ${(await shows()).slice(0, 160)}`); const now = await shows(); await undo.click(); await quiet(); if (await shows() !== was) throw new Error("Undo left something"); await redo.click(); await quiet(); return await shows() === now; }, p);
await step("the next change by hand leaves the assistant's dates standing", async () => { const s = p.locator(".editor [data-sec]").first(); await s.locator(".sec-title").click(); /* a part that is selected already opens for typing at once */ const tool = p.locator(".tools").getByRole("button", { name: "Title", exact: true }); await p.waitForTimeout(400); if (await tool.count()) await tool.click(); await p.keyboard.press("Control+a"); await p.keyboard.type("Typed by hand"); await p.keyboard.press("Enter"); await quiet(); return await title(0) === "Typed by hand" && /2 to 4 Jul/.test(await head()); }, p);
await step("every one of them went by its name, none by taking the whole report", async () => { const [named, whole] = await marks(); console.log(`     by name ${named}, whole ${whole}`); return named === Object.keys(WRITES).length && whole === 0; });
await p.screenshot({ path: `${OUT}/by-ai.png` }); await end();
