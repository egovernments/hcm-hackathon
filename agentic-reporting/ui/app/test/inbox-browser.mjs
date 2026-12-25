// An ill-meant email on the inbox page, in a real browser: nothing of it runs, fetches or sends. Needs a browser, see browser.mjs.
//   node --test test/inbox-browser.mjs
import assert from "node:assert/strict"; import http from "node:http"; import { test } from "node:test";
import { mailPage, SANDBOX } from "../src/sending/mail.mjs";
const esc = (x) => x.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt()};`);

test("an ill-meant email runs nothing, fetches nothing and sends nothing", async () => {
  const seen = []; const front = http.createServer((req, res) => { seen.push(req.url); const all = `<iframe class="ib-mail" sandbox="${SANDBOX}" srcdoc="${esc(mailPage(BAD))}"></iframe>`, rule = /&#60;meta http-equiv=&#34;Content-Security-Policy.*?&#62;/; assert.match(all, rule); res.end(/page$/.test(req.url) ? `<!doctype html><title>quiet</title>${req.url === "/page" ? all : all.replace(rule, "")}` : ""); }); await new Promise((ok) => front.listen(0, "127.0.0.1", ok)); const at = `http://127.0.0.1:${front.address().port}`;
  const BAD = `<script>parent.document.title="ran";document.title="ran"</script><img src="${at}/picture" onerror="top.document.title='ran'"><link rel="stylesheet" href="${at}/style"><style>@import "${at}/import";body{background:url(${at}/background)}</style><iframe src="${at}/frame"></iframe><meta http-equiv="refresh" content="0;url=javascript:top.document.title='ran'"><form action="${at}/form"><button id="send">Send</button></form><a id="go" href="javascript:top.document.title='ran'">x</a><a id="out" href="${at}/link">y</a><p id="end">End</p>`;
  const b = await (await import("./browser.mjs")).launch(); try { const x = await b.newContext(), p = await x.newPage(); const f = p.frameLocator(".ib-mail");
    // the frame alone, without the rule in its first line: still nothing runs and nothing is sent
    await p.goto(at + "/barepage"); await f.locator("#end").waitFor(); await f.locator("#send").click(); await f.locator("#go").click(); await p.waitForTimeout(500); assert.equal(await p.title(), "quiet"); assert.ok(!seen.some((u) => u.startsWith("/form"))); seen.length = 0;
    await p.goto(at + "/page"); await f.locator("#end").waitFor(); await f.locator("#send").click(); await f.locator("#go").click(); await p.waitForTimeout(800);
    assert.equal(await p.title(), "quiet"); assert.deepEqual(seen.filter((u) => u !== "/page" && u !== "/favicon.ico"), []);
    const [tab] = await Promise.all([x.waitForEvent("page", { predicate: (q) => q !== p && !/^about:|^javascript/.test(q.url()) || true }), f.locator("#out").click()]); await p.waitForTimeout(500); assert.ok(tab); assert.ok(seen.includes("/link"), "a link opens in a new tab"); assert.equal(new URL(p.url()).pathname, "/page");
  } finally { await b.close(); front.closeAllConnections(); front.close(); }
});
