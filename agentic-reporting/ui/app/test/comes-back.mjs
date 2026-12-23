// While the data service starts, a page says so in plain words and comes back by itself: APP=http://… node test/comes-back.mjs
import { launch } from "./browser.mjs"; import { APP } from "./kit.mjs"; const b = await launch(); let bad = 0; const ok = (t, what, more = "") => { if (!t) bad++; console.log(t ? "ok  " : "FAIL", what, t ? "" : more); };
const BUSY = JSON.stringify({ ok: false, code: "BUSY", error: "The data service is reading new rules. Try again in a few seconds." });
for (const [hash, path, says, then] of [["#/reports", "**/studio/pack*", /cannot reach the data right now[^]*reading new rules[^]*tries again by itself/i, ".rl-open"], ["#/ask", "**/guide/model*", /reach the data|starting|Reading/i, "h1:has-text(\"Ask about the campaign\")"], ["#/home", "**/guide/model*", /reach the data|starting|Reading/i, "main h1, main h2"]]) {
  const x = await b.newContext({ viewport: { width: 390, height: 844 } }); await x.addInitScript(() => { try { localStorage.setItem("cr.person", '"national"'); } catch {} }); const p = await x.newPage(); p.setDefaultTimeout(45000); let away = true, n = 0;
  await p.route(path, (r) => { n++; return away ? r.fulfill({ status: 503, contentType: "application/json", body: BUSY }) : r.continue(); });
  try {
    await p.goto(APP.replace(/\/$/, "") + "/" + hash); await p.waitForFunction((s) => new RegExp(s, "i").test(document.body.innerText), says.source); const t = await p.locator("body").innerText();
    ok(!/undefined|TypeError|JSON|reading '/.test(t), hash + " no words of a program error", t.slice(0, 200)); const was = n; away = false;
    await p.locator(then).first().waitFor(); ok(n > was, hash + " is there again, and nobody pressed anything");
  } catch (e) { ok(false, hash, e.message.split("\n")[0] + " | " + (await p.locator("body").innerText()).slice(0, 200)); }
  await x.close();
}
console.log(bad ? bad + " FAILED" : "== comes back: all ok"); await b.close(); process.exit(bad ? 1 : 0);
