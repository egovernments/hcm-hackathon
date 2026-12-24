// Starting a report never touches another unfinished one: not from a ready-made report, not from an empty page, not in a second tab. Throwing one away leaves the others.
// On the page where a report is changed (#/edit/<draft>), and under More Settings there. Nothing is saved or sent.
import { APP, start, TITLE } from "./kit.mjs";
const { page, step, end } = await start("many-drafts"), T = TITLE("draft"), p = await page("state"), home = APP.replace(/\/?$/, "/");
const list = async (q) => { await q.goto(home + "#/reports"); await q.reload(); await q.locator(".rl, .g-later, .shelf").first().waitFor({ timeout: 30000 }); await q.waitForTimeout(1200); return (await q.locator(".carry").allInnerTexts()).map((x) => x.replace(/\s+/g, " ")); };
const has = (l, ...n) => { l = l.filter((x) => x.includes(T)); if (l.length !== n.length || !n.every((x) => l.some((y) => y.includes(x)))) throw new Error(JSON.stringify(l)); return l; };
const opened = async (q) => { await q.locator('.tx[data-at="title"]').waitFor({ timeout: 45000 }); await q.waitForTimeout(400); };
/** Types the report's title where it stands on the page. */
const name = async (q, x) => { await q.locator('.tx[data-at="title"]').click(); await q.keyboard.press("Control+a"); await q.keyboard.type(x); await q.keyboard.press("Enter"); await q.waitForTimeout(900); };
const begin = async (q, x) => { await q.goto(home + "?template=t_lessons-by-area"); await opened(q); await name(q, x); };
const carry = async (q, x) => { await list(q); await q.locator(".carry", { hasText: x }).getByRole("button", { name: /^Carry on/ }).click(); await opened(q); };
let parts;
await step("a report begun is in the list, with all its parts", async () => { await begin(p, T + " A"); if (!/#\/edit\/draft-/.test(p.url())) throw new Error(p.url()); parts = /\d+ parts?/.exec(has(await list(p), T + " A")[0])[0]; }, p);
await step("an empty page leaves it alone", async () => { await p.goto(home + "#/templates"); await p.getByRole("button", { name: "from an empty page" }).click(); await p.waitForURL(/#\/edit\/draft-/); await p.waitForTimeout(2500); if (!has(await list(p), T + " A")[0].includes(parts)) throw new Error("parts are missing"); }, p);
await step("a second one stands beside it, also after a reload", async () => { await begin(p, T + " B"); if (!has(await list(p), T + " A", T + " B").every((x) => x.includes(parts))) throw new Error("parts are missing"); }, p);
await step("reloaded while it is open: the change is still there", async () => { await carry(p, T + " A"); await name(p, T + " A2"); await p.reload(); await opened(p); has(await list(p), T + " A2", T + " B"); }, p);
await step("More Settings: a reload in the middle loses nothing", async () => { await carry(p, T + " B"); await p.getByRole("button", { name: "More Settings" }).click(); const t = p.locator(".bar-title input"); await t.fill(T + " B2"); await t.press("Tab"); await p.waitForTimeout(900); has(await list(p), T + " A2", T + " B2"); }, p);
await step("More Settings and Back to the Page: the change stands on the page", async () => { await carry(p, T + " B2"); await p.getByRole("button", { name: "More Settings" }).click(); const t = p.locator(".bar-title input"); await t.fill(T + " B3"); await t.press("Tab"); await p.getByRole("button", { name: "Back to the Page" }).click(); await p.waitForTimeout(900); has(await list(p), T + " A2", T + " B3"); }, p);
const two = await p.context().newPage(); two.setDefaultTimeout(15000);
await step("a second tab begins a third while the first goes on with its own", async () => { await carry(p, T + " A2"); await begin(two, T + " C"); await name(p, T + " A3"); has(await list(two), T + " A3", T + " B3", T + " C"); }, two);
await step("throwing one away leaves the others, in both tabs", async () => { await list(p); await p.locator(".carry", { hasText: T + " B3" }).getByRole("button", { name: /^Throw away/ }).click(); await p.waitForTimeout(1200); has(await list(two), T + " A3", T + " C"); has(await list(p), T + " A3", T + " C"); }, p);
await end();
