// What only a real browser shows, against the mock: nothing moves by itself, a double click counts once, lost connections, keyboard, sizes.
// PLAYWRIGHT=<folder of the playwright package> CHROME=<browser> [ONLY=<part of a name>] node ui/dev/browser-check.mjs (and ui/dev/browser-answers.mjs)
import assert from "node:assert/strict";
import { check, finish } from "./browser.mjs";

const text = (p, sel) => p.locator(sel).first().innerText();

await check("news waits behind a button and nothing in the list moves", {}, async ({ p, go, dev }) => {
  await go("live"); const row = p.locator(".rows .row").nth(2), before = [await row.boundingBox(), (await p.locator(".rows").allInnerTexts()).join()];
  await dev("arrive?n=3"); await p.waitForFunction(() => /^\d+ new$/.test(document.querySelector(".news").textContent)); await p.waitForTimeout(900);
  assert.deepEqual([await row.boundingBox(), (await p.locator(".rows").allInnerTexts()).join()], before);
  await p.click(".news"); assert.notEqual((await p.locator(".rows").allInnerTexts()).join(), before[1]); assert.equal(await text(p, ".news"), "Up to date"); assert.equal(await p.locator("b.new").count(), 3);
});
await check("a child's health stands first; a new report is said without moving anything", {}, async ({ p, go, dev }) => {
  await go("live"); const top = p.locator(".urgent"), n = await top.locator(".row").count(); assert.ok(n >= 1); assert.ok((await top.boundingBox()).y < 200);
  const at = JSON.stringify(await p.locator(".rows .row").first().boundingBox()); await dev("side"); await p.locator(".toast").waitFor({ state: "visible" });
  assert.equal(JSON.stringify(await p.locator(".rows .row").first().boundingBox()), at); await p.waitForTimeout(800); await p.getByRole("button", { name: "Show it" }).click();
  await p.locator(".toast").waitFor({ state: "hidden" }); assert.equal(await top.locator(".row").count(), n + 1);
});
await check("somebody looks after a child: said once, stays first, others see who", {}, async ({ p, go, c, base }) => {
  let posts = 0; p.on("request", (r) => { if (/api\/care/.test(r.url())) posts++; });
  await go("live"); await p.locator(".urgent").getByRole("button", { name: "I'm looking after this" }).first().dblclick(); await p.locator(".urgent").getByText(/You are looking after this, since/).waitFor(); assert.equal(posts, 1);
  await c.request.post(`${base}/api/sign-in`, { data: { person: "p_state" }, headers: { origin: base } }); await p.reload(); await p.locator(".urgent").getByText(/The district data officer in Belepim is looking after this/).waitFor();
});
for (const width of [390, 1366]) await check(`everything a limit held back can be read at ${width}`, { scene: "crowd", width }, async ({ p, go }) => {
  await go("live"); assert.match(await p.title(), /Campaign live/); await p.getByRole("link", { name: "See all of them" }).click(); await p.getByText("23 held back in all.").waitFor(); assert.equal(await p.locator(".held .row").count(), 23); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});
await check("a double click on Yes sends one answer", {}, async ({ p, go, s }) => {
  let posts = 0; p.on("request", (r) => { if (r.method() === "POST" && /approvals/.test(r.url())) posts++; });
  await go("waiting"); const card = p.locator("details.request", { hasText: "for stock?" }).first(); if (!(await card.getAttribute("open") !== null)) await card.locator("summary").click();
  await card.getByRole("button", { name: "Yes, send it" }).dblclick(); await card.getByText("said yes").waitFor(); assert.equal(posts, 1); assert.equal(await card.getByRole("button", { name: "Yes, send it" }).count(), 0);
});
await check("an expired request locks its buttons by itself", {}, async ({ p, go }) => {
  await go("waiting"); const soon = p.locator("details.request", { hasText: "Less than a minute" }); assert.equal(await soon.count(), 1, "the page came too late to see it open");
  const id = await soon.evaluate((el) => { el.dataset.watched = "1"; return el.dataset.watched; }), card = p.locator(`[data-watched="${id}"]`);
  await card.locator("summary", { hasText: "Too late" }).waitFor({ timeout: 70000 });
  for (const b of await card.locator(".choices button").all()) assert.equal(await b.isDisabled(), true);
});
await check("a lost connection is said, and everything is caught up once", {}, async ({ p, go, dev, s }) => {
  await go("live"); await dev("quiet"); await p.locator(".offline").waitFor({ state: "visible" }); assert.match(await text(p, ".offline"), /Not connected since \d+ \w+ \d{4}, \d\d:\d\d/);
  assert.match(await text(p, ".news"), /^As of \d\d:\d\d$/); assert.equal(await p.getByText("Up to date").count(), 0);
  s.world.arrive(); s.world.arrive(); await p.waitForTimeout(700); await dev("loud"); await p.getByRole("button", { name: "Try now" }).click({ timeout: 2000 }).catch(() => {}); // it may have come back by itself just now
  await p.locator(".offline").waitFor({ state: "hidden" });
  await p.waitForFunction(() => document.querySelector(".news").textContent === "2 new"); await p.click(".news"); assert.equal(await p.locator("b.new").count(), 2);
});
await check("text from outside stays text", {}, async ({ p, go }) => { await go("live"); assert.equal(await p.locator(".rows script, .rows .row-sub b").count(), 0); assert.match((await p.locator(".rows").allInnerTexts()).join(), /Since this morning we have nothing/); });
await check("a message, and its story to the end", { pace: 1200 }, async ({ p, go }) => {
  await go("send"); assert.equal(await p.locator("input[name=type]:checked").count(), 0, "something was chosen beforehand"); await p.locator("#text").fill("The road is blocked"); await p.locator("form button[type=submit]").click(); await p.getByText("It isn't said what it is about").waitFor(); assert.equal(await p.locator("#text").inputValue(), "The road is blocked");
  await p.getByRole("button", { name: "Possible side effect" }).click(); assert.equal(await p.locator("input[value='side_effect.reported']").isChecked(), true); assert.doesNotMatch(await p.locator("#hint").innerText(), /^An AI model reads/); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await go("send"); await p.getByRole("button", { name: "Medicine ran out" }).click(); await p.locator("form button[type=submit]").dblclick(); await p.getByRole("link", { name: "See what happens with it" }).click();
  await p.locator(".now", { hasText: "Looking at the stock" }).waitFor(); assert.equal(await p.locator(".stand .state, .stand").first().innerText().then((t) => /Not looked at/.test(t)), false);
  await p.locator(".steps-line").getByText(/for a yes/).waitFor(); assert.equal(await p.locator(".now").count(), 0); assert.equal(await p.locator("h1").count(), 1);
  const more = p.locator(".more"); assert.equal(await more.locator("summary").innerText(), "1 more step"); assert.equal(await p.getByText("It will be looked at again later").isVisible(), false); await more.locator("summary").click(); await p.getByText("It will be looked at again later").waitFor(); assert.ok((await more.locator("summary").boundingBox()).height >= 44); assert.match(await text(p, ".split"), /Starts from\s+A message that came in by/);
  await p.getByRole("link", { name: "Answer it" }).waitFor(); assert.ok(await p.locator(".tech-item").count() > 3);
});
await check("a call the caller didn't confirm: said on the page, in the story and at the request, and only then", {}, async ({ p, go }) => {
  await go("live"); const call = (text, more) => p.evaluate(async ([text, more]) => { const place = (await (await fetch("/api/me")).json()).places[0]; const r = await fetch("/api/capture", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ channel: "call", place: place.path ?? place, text, key: text, ...more }) }); return [r.status, (await r.json()).event?.chain]; }, [text, more]);
  const [s1, no] = await call("The caller hung up early", { confirmed: false }), [s2, silent] = await call("Nothing said about it", {}), [s3] = await call("Odd one", { confirmd: false }); assert.deepEqual([s1, s2, s3], [202, 202, 400]);
  await p.waitForTimeout(1500); await go("story/" + encodeURIComponent(no)); await p.locator(".steps-line .caution", { hasText: "Not confirmed by the caller" }).waitFor();
  await go("story/" + encodeURIComponent(silent)); await p.locator(".steps-line").getByText("Nothing said about it").waitFor(); assert.equal(await p.getByText("Not confirmed by the caller").count(), 0);
  await go("live"); await p.locator(".row-sub", { hasText: "Not confirmed by the caller" }).first().waitFor();
  await go("waiting"); await p.locator("details.request .why-part", { hasText: "Not confirmed by the caller" }).first().waitFor({ state: "attached" }); assert.equal(await p.locator("details.request .why-part", { hasText: "Not confirmed by the caller" }).count(), 1);
});
await check("reports to read: seen once", {}, async ({ p, go }) => { await go("waiting"); const b = p.locator("button:visible", { hasText: /^Seen$/ }), n = await b.count(); await b.first().dblclick(); await p.waitForFunction((n) => [...document.querySelectorAll("button")].filter((x) => x.textContent === "Seen" && !x.hidden).length === n, n - 1); });
await check("words in an event of another type are shown, on the list and in its story", {}, async ({ p, go }) => {
  await go("waiting"); const row = p.locator("li.row", { hasText: "One box was open" }); await row.waitFor(); await row.getByRole("link").click();
  await p.locator(".steps-line blockquote", { hasText: "One box was open" }).waitFor(); await go("live"); await p.locator(".row", { hasText: "Mavimorno received" }).first().waitFor();
});
await check("a slow first answer: news in between doesn't leave the page empty", {}, async ({ p, go, dev }) => {
  let n = 0; await p.route("**/api/approvals", async (r) => { if (!n++) await new Promise((ok) => setTimeout(ok, 5000)); await r.continue().catch(() => {}); });
  await go("waiting"); await dev("arrive?n=1"); await p.waitForTimeout(7000);
  assert.ok(n > 1, "no second request came in between, so this tested nothing"); assert.ok(await p.locator("details.request").count() > 0, "still loading"); assert.ok(await p.locator("button:visible", { hasText: /^Seen$/ }).count() > 0, "the reports are missing");
});
await check("keyboard: skip link, open a request, say no", {}, async ({ p, go }) => {
  await go("waiting"); await p.keyboard.press("Tab"); assert.equal(await p.evaluate(() => document.activeElement.className), "skip");
  await p.locator("details.request summary").nth(1).focus(); await p.keyboard.press("Enter"); assert.notEqual(await p.locator("details.request").nth(1).getAttribute("open"), null);
  await p.locator("details.request").nth(1).locator(".choices button").nth(1).focus(); await p.keyboard.press("Enter"); await p.locator("details.request").nth(1).locator(".dg-alert").waitFor();
});
for (const width of [390, 1366]) await check(`real accounts at ${width}: sign in, back to the story, run out, typed text kept, sign out`, { signIn: "token", width }, async ({ p, go, dev, s, base }) => {
  const id = s.world.since(null).find((e) => e.data?.text)?.chain ?? "x", hash = "#/story/" + encodeURIComponent(id), button = p.getByRole("link", { name: "Sign in", exact: true }), fits = async () => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p.goto(`${base}/${hash}`); await p.locator("h1", { hasText: "Sign in" }).waitFor(); assert.equal(await p.locator(".people, nav").count(), 0); assert.equal(await button.getAttribute("href"), "/auth/login?next=/"); await fits();
  await button.click(); await p.locator(".who").waitFor(); assert.equal(await p.evaluate(() => location.hash), hash); assert.match(await text(p, ".who"), /Test Person\s+District data officer/); await fits();
  await p.locator(".who").click(); await p.locator("dialog").getByText("Belepim, Zemebodor").waitFor(); assert.equal(await p.locator("dialog .people").count(), 0); assert.ok((await p.getByRole("link", { name: "Sign out" }).boundingBox()).height >= 43.5); await p.keyboard.press("Escape");
  const gone = async (title) => { await p.locator("h1", { hasText: title }).waitFor(); assert.doesNotMatch(await p.evaluate(() => document.documentElement.outerHTML + document.title + location.href), /Test Person|District data|Belepim|Belozu|Half a|story/); assert.equal(await p.locator("nav, .who").count(), 0); };
  await go("send"); await p.locator("#text").fill("Half a sentence"); await p.locator("input[name=type][value='stock.reported_out']").check(); await p.locator(".seg-item", { hasText: "WhatsApp" }).click(); await dev("expire"); await gone("Your sign-in has ended"); await fits();
  await p.reload(); await p.locator("h1", { hasText: "Sign in" }).waitFor(); await button.click(); await p.locator("#text").waitFor(); assert.equal(await p.locator("#text").inputValue(), "Half a sentence"); assert.equal(await p.locator("input[value=whatsapp]").isChecked(), true); assert.equal(await p.locator("input[value='stock.reported_out']").isChecked(), true, "the choice of what it is about was lost"); assert.equal(await p.evaluate(() => sessionStorage.length), 0);
  await dev("forget"); await p.locator("form button[type=submit]").click(); await gone("Your sign-in has ended"); await dev("next?person=p_state"); await button.click(); await p.locator(".who", { hasText: "State programme manager" }).waitFor(); await go("send"); assert.equal(await p.locator("#text").inputValue(), "", "typed text went to somebody else");
  await p.locator(".who").click(); await p.getByRole("link", { name: "Sign out" }).click(); await p.locator("h1", { hasText: "Sign in" }).waitFor(); assert.equal(await p.evaluate(() => sessionStorage.length), 0);
  await dev("door?open=no"); await p.reload(); await p.locator("h1", { hasText: "Signing in isn't possible right now" }).waitFor();
});
await check("real accounts: nothing of the person before stays; no loop; another person in another tab; 503 clears nothing", { signIn: "token" }, async ({ p, go, dev, c, base }) => {
  const look = () => p.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))), button = p.getByRole("link", { name: "Sign in", exact: true }), who = (t) => p.locator(".who", { hasText: t }).waitFor(); let logins = 0; p.on("request", (r) => { if (/auth\/login/.test(r.url())) logins++; });
  await p.goto(`${base}/`); await button.click(); await who("District data officer"); await go("live"); await p.locator(".fig").first().waitFor(); logins = 0;
  await dev("door?open=no"); await look(); await p.waitForTimeout(700); assert.ok(await p.locator(".fig").count() > 0); await who("District data officer"); await dev("door?open=yes");
  await dev("next?person=p_state"); const q = await c.newPage(); await q.goto(`${base}/auth/login?next=/`); await q.locator(".who").waitFor(); await look(); await who("State programme manager"); await q.close();
  await go("live"); await dev("next?person=p_district"); await dev("expire"); await who("District data officer"); assert.equal(logins, 1, "nothing typed: straight to the sign-in");
  await dev("expire"); await p.locator("h1", { hasText: "Your sign-in has ended" }).waitFor(); await p.waitForTimeout(1500); assert.equal(logins, 1, "a loop"); assert.doesNotMatch(await p.evaluate(() => document.documentElement.outerHTML), /Test Person|class="fig"/);
  const r = await c.newPage(); await r.goto(`${base}/auth/login?next=/`); await r.locator(".who").waitFor(); await look(); await who("District data officer");
});
await check("the menu of made-up people: a sign-in that ended clears the page too, typed text only for the same person", {}, async ({ p, go, dev }) => {
  const choose = (t) => p.locator(".people button", { hasText: t }).click(); await go("send"); await p.locator("#text").fill("Half a sentence"); await dev("expire"); await p.locator("h1", { hasText: "Who are you?" }).waitFor(); assert.equal(await p.locator("nav, .who, textarea").count(), 0); assert.doesNotMatch(await p.evaluate(() => document.documentElement.outerHTML), /Half a sentence/);
  await choose("District data officer"); await p.locator("#text").waitFor(); assert.equal(await p.locator("#text").inputValue(), "Half a sentence"); await dev("expire"); await p.locator("h1", { hasText: "Who are you?" }).waitFor(); await choose("State programme manager"); await p.locator(".who", { hasText: "State" }).waitFor(); await go("send"); assert.equal(await p.locator("#text").inputValue(), "");
});
await check("real accounts: an answer half typed in a story is there again", { signIn: "token" }, async ({ p, dev, base }) => {
  await p.goto(`${base}/`); await p.getByRole("link", { name: "Sign in", exact: true }).click(); await p.locator(".rows .row").first().waitFor();
  let found = false; const links = await p.locator("main a.row").evaluateAll((all) => all.map((a) => a.getAttribute("href")));
  for (const l of links) { await p.goto(`${base}/${l}`); await p.waitForTimeout(500); if (await p.locator(".reply input[name=reply]").count()) { found = true; break; } }
  assert.ok(found, "no story to answer"); await p.evaluate(() => { for (let d = document.querySelector(".reply input[name=reply]"); d; d = d.parentElement) if (d.tagName === "DETAILS") d.open = true; });
  const field = p.locator(".reply input[name=reply]").first(); await field.fill("I am on my"); await dev("expire"); await p.locator("h1", { hasText: "Your sign-in has ended" }).waitFor(); await p.getByRole("link", { name: "Sign in", exact: true }).click(); await p.locator(".who").waitFor(); await field.waitFor(); assert.equal(await field.inputValue(), "I am on my");
});
await check("real accounts: an account without a role can only sign out", { signIn: "token", person: "p_admin" }, async ({ p, base }) => {
  await p.goto(`${base}/`); await p.getByRole("link", { name: "Sign in", exact: true }).click(); await p.locator("h1", { hasText: "Your account can't open this page" }).waitFor(); await p.getByRole("link", { name: "Sign out" }).click(); await p.locator("h1", { hasText: "Sign in" }).waitFor();
});
await check("real accounts: a role without access can only sign out", { signIn: "token", person: "p_partner" }, async ({ p, base }) => {
  await p.goto(`${base}/`); await p.getByRole("link", { name: "Sign in", exact: true }).click(); await p.locator("h1", { hasText: "isn't for your role" }).waitFor(); assert.equal(await p.locator("nav, .people").count(), 0); await p.getByRole("link", { name: "Sign out" }).click(); await p.locator("h1", { hasText: "Sign in" }).waitFor();
});
for (const width of [390, 1366]) await check(`a link to the newest shortage at ${width}: found, not there yet, and then opened`, { scene: "empty", width }, async ({ p, go, s, base }) => {
  await p.goto(`${base}/#/story/latest?place=Belozu`); await p.locator("h1", { hasText: "No shortage has been reported from Belozu yet" }).waitFor(); await p.getByRole("link", { name: "Go to Live" }).waitFor(); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await go("story/latest?place=%3Cb%3EPay%20here"); await p.locator("h1", { hasText: "from this place yet" }).waitFor(); assert.equal(await p.getByText("Pay here").count(), 0);
  await go("story/latest?place=Belozu"); const sent = await p.evaluate(async () => { const place = (await (await fetch("/api/me")).json()).places.find((x) => x.endsWith("Belozu")); const r = await fetch("/api/capture", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ channel: "sms", place, text: "We have no more medicine", key: "k" }) }); return (await r.json()).event.chain; });
  await p.waitForFunction((c) => location.hash === "#/story/" + encodeURIComponent(c), sent); await p.locator(".steps-line").getByText("We have no more medicine").waitFor();
  await go("story/latest?place=Belozu&answered=1"); await p.locator("h1", { hasText: "Nobody has answered a request from Belozu yet" }).waitFor();
});
for (const width of [390, 1366]) for (const ill of [false, true]) await check(`after the yes at ${width}${ill ? ", with a health message nobody answered" : ""}: the head says so, the rest is named`, { width }, async ({ p, go }) => {
  await go("send"); await p.locator("select[name=place]").selectOption({ label: "Belozu, Belepim" }); await p.locator("input[name=type][value='report.received']").check(); await p.locator("#text").fill(ill ? "No more medicine, and a child is very tired" : "No more medicine for the yes check"); await p.locator("form button[type=submit]").click(); await p.getByRole("link", { name: "See what happens with it" }).click(); await p.getByRole("link", { name: "Answer it" }).waitFor(); assert.equal(await p.locator(".decided, .alarm, .also").count(), 0); const story = p.url();
  await go("waiting"); const card = p.locator("details.request", { hasText: ill ? "a child is very tired" : "for the yes check" }); if ((await card.getAttribute("open")) === null) await card.locator("summary").click(); await card.getByRole("button", { name: "Yes, send it" }).click(); await card.getByText("You said yes").waitFor(); await p.goto(story);
  await p.locator(".act .decided", { hasText: /You said yes\s*14 Jul 2026, \d\d:\d\d/ }).waitFor(); assert.equal(await p.getByText("Answer it", { exact: true }).count(), 0); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const link = p.getByRole("button", { name: ill ? "Reply to the message about somebody's health" : "Reply to the message about Belozu" }); assert.equal(await p.locator(".alarm").count(), ill ? 1 : 0); assert.equal(await p.locator(".rest button").count(), 1); assert.ok((await link.boundingBox()).height >= 43.5); if (ill) assert.ok((await p.locator(".alarm").boundingBox()).y < 420);
  await link.click(); await p.locator(".reply[open] input").fill("I am on my way"); await p.keyboard.press("Enter"); await p.locator(".rest button").waitFor({ state: "detached" }); assert.equal(await p.locator(".alarm").count(), 0); await p.locator(".act .decided").waitFor();
});
for (const width of [360, 1366]) for (const [end, words] of [["refused", "but it was stopped and not sent"], ["failed", "but it wasn't sent"], ["unsure", "but nobody knows whether it was sent"]]) await check(`after a yes that ended as ${end} at ${width}: the head doesn't sound as if it had arrived`, { width }, async ({ p, go }) => {
  await go("send"); await p.locator("select[name=place]").selectOption({ label: "Belozu, Belepim" }); await p.locator("input[name=type][value='report.received']").check(); await p.locator("#text").fill(`No more medicine, stop the yes: ${end}`); await p.locator("form button[type=submit]").click(); await p.getByRole("link", { name: "See what happens with it" }).click(); await p.getByRole("link", { name: "Answer it" }).waitFor(); const story = p.url();
  await go("waiting"); const card = p.locator("details.request", { hasText: `stop the yes: ${end}` }); if ((await card.getAttribute("open")) === null) await card.locator("summary").click(); await card.getByRole("button", { name: "Yes, send it" }).click(); await card.getByText("You said yes").waitFor(); await p.goto(story);
  await p.locator(".act .decided", { hasText: `You said yes, ${words}` }).waitFor(); assert.equal(await p.locator('.act [data-i="success"]').count(), 0, "a green tick"); assert.equal(await p.locator('.act [data-i="warning"]').count(), 1); assert.equal(await p.locator(".alarm.vain").count(), end === "unsure" ? 0 : 1); if (end === "refused") { await p.locator(".alarm.vain", { hasText: "already got 6 messages" }).waitFor(); await p.locator(".stand", { hasText: "Not done" }).waitFor(); }
  const title = await p.locator("h1").boundingBox(), said = await p.locator(".act .decided").boundingBox(); assert.ok(title.width >= Math.min(300, width * 0.4) && title.height < 150, `the title has room: ${title.width} x ${title.height}`); if (width === 360) assert.ok(said.y >= title.y + title.height && said.y + said.height < 640, `the sentence stands under it, in sight: ${said.y}`);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});
for (const width of [390, 1366]) await check(`a story whose status never comes says so and opens by itself later (${width})`, { width }, async ({ p, go }) => {
  await go("live"); await p.locator('.rows a[href*="#/story/"]').first().waitFor(); const href = await p.locator('.rows a[href*="#/story/"]').first().getAttribute("href"); let away = true;
  await p.route("**/api/status", (r) => (away ? r.abort() : r.continue())); await go(href.replace(/^.*#\//, "")); await p.reload(); await p.getByText("The story opens by itself as soon as it does.").waitFor({ timeout: 12_000 }); assert.equal(await p.getByText("Loading the story").count(), 0); assert.equal(await p.locator(".step-text").count(), 0);
  away = false; await p.locator(".step-text").first().waitFor({ timeout: 45_000 }); assert.equal(await p.getByText("The story opens by itself").count(), 0); assert.notEqual(await p.locator("h1").innerText(), "The story isn't open yet"); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});
for (const by of ["itself", "the button"]) await check(`a story whose first request fails opens afterwards, by ${by}, with its steps`, { width: by === "itself" ? 390 : 1366 }, async ({ p, go }) => {
  await go("live"); await p.locator('.rows a[href*="#/story/"]').first().waitFor(); const href = await p.locator('.rows a[href*="#/story/"]').first().getAttribute("href"); let away = true; const pressed = () => p.evaluate(() => window.pressed === true); await p.evaluate(() => document.addEventListener("click", (e) => { if (e.target.textContent === "Try again") window.pressed = true; }, true)); // by the button: only the request it starts gets through
  await p.route("**/api/chain/*", async (r) => (away || (by === "the button" && !(await pressed())) ? r.abort() : r.continue())); await go(href.replace(/^.*#\//, "")); await p.locator("h1", { hasText: "The story can't be loaded" }).waitFor(); assert.equal(await p.locator(".step-text").count(), 0);
  away = false; if (by === "the button") await p.getByRole("button", { name: "Try again" }).click(); await p.locator(".step-text").first().waitFor({ timeout: 45_000 }); assert.equal(await p.getByRole("button", { name: "Try again" }).count(), 0); assert.equal(await p.getByText("can't be reached").count(), 0); assert.notEqual(await p.locator("h1").innerText(), "The story can't be loaded");
});
for (const width of [360, 1366]) await check(`a stopped yes beside an unanswered health message at ${width}: the health message stands first, in sight`, { width }, async ({ p, go }) => {
  await go("send"); await p.locator("select[name=place]").selectOption({ label: "Belozu, Belepim" }); await p.locator("input[name=type][value='report.received']").check(); await p.locator("#text").fill("No more medicine, and a child is very tired, stop the yes: refused"); await p.locator("form button[type=submit]").click(); await p.getByRole("link", { name: "See what happens with it" }).click(); await p.getByRole("link", { name: "Answer it" }).waitFor(); const story = p.url();
  await go("waiting"); const card = p.locator("details.request", { hasText: "stop the yes: refused" }); if ((await card.getAttribute("open")) === null) await card.locator("summary").click(); await card.getByRole("button", { name: "Yes, send it" }).click(); await card.getByText("You said yes").waitFor(); await p.goto(story); await p.locator(".alarm.vain").waitFor();
  const health = p.locator(".rest .alarm").first(); assert.equal(await health.evaluate((e) => e.classList.contains("vain")), false, "the stopped yes stands above it"); await health.getByRole("button", { name: "Reply to the message about somebody's health" }).waitFor(); const box = await health.boundingBox(); assert.ok(box.y + box.height < 640, `in sight: ${box.y + box.height}`);
});
for (const [width, height] of [[360, 740], [390, 844], [1366, 844]]) await check(`an unclear health message comes first at ${width}, and nothing says that nothing needs you`, { scene: "empty", width }, async ({ p, go, dev, c }) => {
  await p.setViewportSize({ width, height }); await go("live"); await p.locator("h1", { hasText: "Nothing needs you now" }).waitFor();
  await dev("unclear"); await p.locator("h1", { hasText: "1 health report is unanswered" }).waitFor(); await p.locator(".toast", { hasText: "New report that may be about a child's health" }).waitFor(); await p.waitForTimeout(800); await p.getByRole("button", { name: "Show it" }).click(); // said at once, moved only on wish
  for (const again of [false, true]) { if (again) { await p.reload(); await p.locator(".unclear .row").waitFor(); await p.waitForTimeout(400); }
    const text = p.locator(".unclear").getByText("Not clear whether it is about a child's health"), box = await text.boundingBox(), y = box.y + box.height; assert.ok(y > 0 && y < height - 80, `it ends at ${y}`); assert.equal(await p.getByText("Nothing needs you now").count(), 0); assert.ok((await p.locator(".unclear").boundingBox()).y < (await p.locator("h1").boundingBox()).y); assert.ok(await p.getByRole("button", { name: "I'm looking after this" }).isVisible()); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); }
  await dev("side"); await p.locator(".toast", { hasText: "New report about a child's health" }).waitFor(); await p.waitForTimeout(800); await p.getByRole("button", { name: "Show it" }).click(); await p.locator("h1", { hasText: "2 health reports are unanswered" }).waitFor(); assert.ok((await p.locator(".urgent").boundingBox()).y < (await p.locator(".unclear").boundingBox()).y, "the clear one before the unclear one");
  await p.locator(".unclear .row").click(); await p.getByRole("button", { name: "Answer it" }).click(); await p.locator(".reply[open] input").fill("I am looking into it"); await p.keyboard.press("Enter"); await p.getByText("I am looking into it").waitFor(); await go("live"); await p.locator("h1", { hasText: "1 health report is unanswered" }).waitFor(); assert.equal(await p.locator(".unclear").isVisible(), false);
});
await check("nothing is claimed about sending when the engine doesn't say it", { scene: "unknown" }, async ({ p, go }) => { for (const x of ["live", "waiting", "agents"]) { await go(x); await p.locator(".strip", { hasText: "Replay" }).waitFor(); assert.equal(await p.getByText(/Nobody receives|reaches nobody|shorter for the demo/).count(), 0, x); } });
await check("the link to the shortage somebody has just answered", {}, async ({ p, go }) => {
  await go("send"); await p.locator("select[name=place]").selectOption({ label: "Belozu, Belepim" }); await p.locator("input[name=type][value='report.received']").check(); await p.locator("#text").fill("We have no more medicine at all"); await p.locator("form button[type=submit]").click(); await p.getByRole("link", { name: "See what happens with it" }).click(); await p.getByRole("link", { name: "Answer it" }).waitFor(); const story = await p.evaluate(() => location.hash);
  await go("waiting"); const card = p.locator("details.request", { hasText: "We have no more medicine at all" }); if ((await card.getAttribute("open")) === null) await card.locator("summary").click(); await card.getByRole("button", { name: "Yes, send it" }).click(); await p.getByText("You said yes").first().waitFor();
  await go("story/latest?place=Belozu&answered=1"); await p.waitForFunction((h) => location.hash === h, story); await p.locator(".stand", { hasText: "Waiting for a reply" }).waitFor(); assert.equal(await p.getByText("Waiting for an answer").count() + await p.getByRole("link", { name: "Answer it" }).count(), 0); await p.goBack(); assert.doesNotMatch(await p.evaluate(() => location.hash), /latest/);
});
await check("a partner sees one friendly page", { person: "p_partner" }, async ({ p, go }) => { await go("live"); assert.match(await text(p, "h1"), /isn't for your role/); assert.equal(await p.locator("nav").count(), 0); });
await check("stop: one press, and the page says so", { person: "p_national" }, async ({ p, go }) => { await go("live"); await p.getByRole("button", { name: "Stop all actions" }).click(); await p.locator(".pulse", { hasText: "The engine is stopped" }).waitFor(); });
for (const scene of ["day", "empty", "unknown", "crowd", "stopped", "parked"]) for (const width of [390, 1366]) await check(`${scene} at ${width}: nothing sticks out, everything to press is 44 pixels high`, { scene, width, person: "p_state" }, async ({ p, go }) => {
  for (const page of ["live", "send", "waiting", "agents"]) {
    await go(page); const bad = await p.evaluate(() => [document.documentElement.scrollWidth > innerWidth && `page ${document.documentElement.scrollWidth}`, ...[...document.querySelectorAll("button, summary, select, textarea, nav a, a.row, .pick, .seg-item")].map((el) => [el.getBoundingClientRect(), el]).filter(([r]) => r.height && r.height < 43.5).map(([r, el]) => `${Math.round(r.height)} ${el.textContent.slice(0, 30)}`)].filter(Boolean));
    assert.deepEqual(bad, [], page); assert.doesNotMatch(await p.locator("body").innerText(), /undefined|NaN|\[object|\bnull\b|\bev_|[a-z]+\.[a-z]+_[a-z]+/, page);
  }
});
for (const width of [1366, 390]) await check(`emails to the test inbox: previews are called previews, a failed email stands in the story (${width})`, { scene: "mail", width }, async ({ p, go, dev, base }) => {
  await go("live"); await p.locator(".strip", { hasText: "No real person gets anything" }).waitFor(); assert.equal(await p.getByText("Nobody receives anything").count(), 0);
  const says = "The agents' answers are prepared for this demo. No AI model reads the messages here."; await p.locator(".strip", { hasText: says }).waitFor(); await go("agents"); await p.locator("main .page-head", { hasText: says }).waitFor(); if (process.env.PICS) await p.screenshot({ path: `${process.env.PICS}/agents-${width}.png` }); await go("live");
  for (let i = 0; i < 2; i++) await dev("side");
  await p.reload(); await p.locator(".rows .row").first().waitFor(); const links = await p.locator('.rows a[href*="#/story/"], .urgent a[href*="#/story/"]').evaluateAll((all) => [...new Set(all.map((x) => x.getAttribute("href")))]); let words = "";
  for (const x of links.slice(0, 6)) { await p.goto(base + "/" + x); await p.locator(".step-text").first().waitFor(); await p.waitForTimeout(300); const here = await p.locator("main").innerText(); words += here; if (/The email wasn't sent/.test(here) && process.env.PICS) await p.screenshot({ path: `${process.env.PICS}/mail-${width}.png`, fullPage: true }); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); }
  // Opened by its link, the story can be there before the engine's status: it must not say meanwhile that a preview was sent.
  await p.route("**/api/status", async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue(); });
  let direct = ""; for (const x of links.slice(0, 6)) { await p.goto(base + "/" + x); await p.reload(); await p.waitForTimeout(700); assert.doesNotMatch(await p.locator("main").innerText(), /got a message by|Also sent by email\./); await p.locator(".step-text").first().waitFor(); direct += await p.locator("main").innerText(); }
  await p.unroute("**/api/status"); assert.doesNotMatch(direct, /got a message by WhatsApp|Also sent by email\./); assert.match(direct, /Preview only: it is shown here/);
  assert.match(words, /Preview only: it is shown here and wasn't sent this way\./); assert.match(words, /The email wasn't sent: The test inbox didn't answer\./); assert.match(words, /Also sent by email, to our test inbox\./); assert.doesNotMatch(words, /got a message by WhatsApp|reach nobody/);
});
await finish();
